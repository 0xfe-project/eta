#pragma once

#include "json_util.h"

#include <d3d11.h>
#include <dxgi1_2.h>
#include <objbase.h>
#include <wincodec.h>

#include <algorithm>
#include <cstdint>
#include <string>
#include <vector>

namespace eta_cs {

struct CapturedFrame {
  std::vector<uint8_t> png;
  int width = 0;
  int height = 0;
  std::string method;  // "dxgi" | "gdi_desktop" | "rdp_window"
};

// Encodes top-down BGRA32 pixels (width * 4 <= stride) into a PNG byte vector via WIC.
inline bool encodeBgraToPng(const uint8_t* pixels,
                            int width,
                            int height,
                            int stride,
                            std::vector<uint8_t>& outPng,
                            std::string* errOut = nullptr) {
  if (!pixels || width <= 0 || height <= 0 || stride < width * 4) {
    if (errOut) *errOut = "Invalid pixel buffer dimensions";
    return false;
  }

  ComPtr<IWICImagingFactory> factory;
  HRESULT hr = CoCreateInstance(CLSID_WICImagingFactory, nullptr,
                                CLSCTX_INPROC_SERVER,
                                IID_PPV_ARGS(factory.put()));
  if (FAILED(hr)) {
    if (errOut) *errOut = "CoCreateInstance(CLSID_WICImagingFactory) failed";
    return false;
  }

  ComPtr<IStream> memStream;
  hr = CreateStreamOnHGlobal(nullptr, TRUE, memStream.put());
  if (FAILED(hr)) {
    if (errOut) *errOut = "CreateStreamOnHGlobal failed";
    return false;
  }

  ComPtr<IWICBitmapEncoder> encoder;
  hr = factory->CreateEncoder(GUID_ContainerFormatPng, nullptr, encoder.put());
  if (FAILED(hr)) {
    if (errOut) *errOut = "CreateEncoder(PNG) failed";
    return false;
  }

  hr = encoder->Initialize(memStream.get(), WICBitmapEncoderNoCache);
  if (FAILED(hr)) {
    if (errOut) *errOut = "IWICBitmapEncoder::Initialize failed";
    return false;
  }

  ComPtr<IWICBitmapFrameEncode> frame;
  ComPtr<IPropertyBag2> props;
  hr = encoder->CreateNewFrame(frame.put(), props.put());
  if (FAILED(hr)) {
    if (errOut) *errOut = "CreateNewFrame failed";
    return false;
  }

  hr = frame->Initialize(props.get());
  if (FAILED(hr)) {
    if (errOut) *errOut = "IWICBitmapFrameEncode::Initialize failed";
    return false;
  }

  hr = frame->SetSize(static_cast<UINT>(width), static_cast<UINT>(height));
  if (FAILED(hr)) {
    if (errOut) *errOut = "SetSize failed";
    return false;
  }

  WICPixelFormatGUID pixelFormat = GUID_WICPixelFormat32bppBGRA;
  hr = frame->SetPixelFormat(&pixelFormat);
  if (FAILED(hr)) {
    if (errOut) *errOut = "SetPixelFormat failed";
    return false;
  }

  // Ensure opaque alpha when source surfaces leave alpha as 0x00 (common on GDI/DXGI desktop).
  std::vector<uint8_t> opaque(static_cast<size_t>(width) *
                              static_cast<size_t>(height) * 4);
  for (int y = 0; y < height; ++y) {
    const uint8_t* srcRow = pixels + static_cast<size_t>(y) * stride;
    uint8_t* dstRow =
        opaque.data() + static_cast<size_t>(y) * static_cast<size_t>(width) * 4;
    std::memcpy(dstRow, srcRow, static_cast<size_t>(width) * 4);
    for (int x = 0; x < width; ++x) {
      dstRow[static_cast<size_t>(x) * 4 + 3] = 0xFF;
    }
  }

  hr = frame->WritePixels(static_cast<UINT>(height),
                          static_cast<UINT>(width * 4),
                          static_cast<UINT>(opaque.size()), opaque.data());
  if (FAILED(hr)) {
    if (errOut) *errOut = "WritePixels failed";
    return false;
  }

  hr = frame->Commit();
  if (FAILED(hr)) {
    if (errOut) *errOut = "Frame Commit failed";
    return false;
  }

  hr = encoder->Commit();
  if (FAILED(hr)) {
    if (errOut) *errOut = "Encoder Commit failed";
    return false;
  }

  HGLOBAL hMem = nullptr;
  hr = GetHGlobalFromStream(memStream.get(), &hMem);
  if (FAILED(hr) || !hMem) {
    if (errOut) *errOut = "GetHGlobalFromStream failed";
    return false;
  }

  STATSTG stat{};
  hr = memStream->Stat(&stat, STATFLAG_NONAME);
  if (FAILED(hr)) {
    if (errOut) *errOut = "IStream::Stat failed";
    return false;
  }

  size_t byteLen = static_cast<size_t>(stat.cbSize.QuadPart);
  void* locked = GlobalLock(hMem);
  if (!locked) {
    if (errOut) *errOut = "GlobalLock failed";
    return false;
  }

  outPng.assign(static_cast<const uint8_t*>(locked),
                static_cast<const uint8_t*>(locked) + byteLen);
  GlobalUnlock(hMem);
  return true;
}

// Captures the composited desktop inside the active Child Session.
// Primary: DXGI Output Duplication (full GPU/DWM surface, zero cursor).
// Fallback: Desktop DC BitBlt (SRCCOPY without cursor, handles RDP software adapters).
class DesktopCapturer {
 public:
  DesktopCapturer() = default;
  ~DesktopCapturer() { resetDxgi(); }

  std::string activeMethod() const {
    return dxgiAvailable_ ? "dxgi" : "gdi_desktop";
  }

  bool capture(CapturedFrame& out, std::string* errOut = nullptr) {
    if (tryCaptureDxgi(out)) {
      return true;
    }
    return captureGdiDesktop(out, errOut);
  }

 private:
  ComPtr<ID3D11Device> device_;
  ComPtr<ID3D11DeviceContext> context_;
  ComPtr<IDXGIOutputDuplication> duplication_;
  ComPtr<ID3D11Texture2D> staging_;
  int stagingW_ = 0;
  int stagingH_ = 0;
  bool dxgiAvailable_ = false;
  bool dxgiUnsupported_ = false;
  std::vector<uint8_t> lastDxgiPng_;
  int lastDxgiW_ = 0;
  int lastDxgiH_ = 0;

  void resetDxgi() {
    staging_.reset();
    duplication_.reset();
    context_.reset();
    device_.reset();
    stagingW_ = 0;
    stagingH_ = 0;
    dxgiAvailable_ = false;
  }

  bool initDxgi() {
    if (dxgiUnsupported_) return false;
    resetDxgi();

    D3D_FEATURE_LEVEL level{};
    const D3D_DRIVER_TYPE drivers[] = {D3D_DRIVER_TYPE_HARDWARE,
                                       D3D_DRIVER_TYPE_WARP};
    HRESULT hr = E_FAIL;
    for (auto drv : drivers) {
      hr = D3D11CreateDevice(nullptr, drv, nullptr,
                             D3D11_CREATE_DEVICE_BGRA_SUPPORT, nullptr, 0,
                             D3D11_SDK_VERSION, device_.put(), &level,
                             context_.put());
      if (SUCCEEDED(hr)) break;
    }
    if (FAILED(hr) || !device_) {
      dxgiUnsupported_ = true;
      return false;
    }

    ComPtr<IDXGIDevice> dxgiDevice;
    hr = device_->QueryInterface(IID_PPV_ARGS(dxgiDevice.put()));
    if (FAILED(hr)) {
      resetDxgi();
      dxgiUnsupported_ = true;
      return false;
    }

    ComPtr<IDXGIAdapter> adapter;
    hr = dxgiDevice->GetAdapter(adapter.put());
    if (FAILED(hr)) {
      resetDxgi();
      dxgiUnsupported_ = true;
      return false;
    }

    ComPtr<IDXGIOutput> output;
    hr = adapter->EnumOutputs(0, output.put());
    if (FAILED(hr)) {
      resetDxgi();
      return false;
    }

    ComPtr<IDXGIOutput1> output1;
    hr = output->QueryInterface(IID_PPV_ARGS(output1.put()));
    if (FAILED(hr)) {
      resetDxgi();
      dxgiUnsupported_ = true;
      return false;
    }

    hr = output1->DuplicateOutput(device_.get(), duplication_.put());
    if (FAILED(hr)) {
      resetDxgi();
      if (hr == DXGI_ERROR_UNSUPPORTED || hr == E_ACCESSDENIED) {
        dxgiUnsupported_ = true;
      }
      return false;
    }

    dxgiAvailable_ = true;
    return true;
  }

  bool tryCaptureDxgi(CapturedFrame& out) {
    if (!duplication_ && !initDxgi()) {
      return false;
    }

    for (int attempt = 0; attempt < 2; ++attempt) {
      DXGI_OUTDUPL_FRAME_INFO info{};
      ComPtr<IDXGIResource> resource;
      HRESULT hr = duplication_->AcquireNextFrame(80, &info, resource.put());

      if (hr == DXGI_ERROR_WAIT_TIMEOUT) {
        if (!lastDxgiPng_.empty()) {
          out.png = lastDxgiPng_;
          out.width = lastDxgiW_;
          out.height = lastDxgiH_;
          out.method = "dxgi";
          return true;
        }
        // No frame yet (first capture on idle screen); let GDI desktop capture supply it.
        return false;
      }

      if (hr == DXGI_ERROR_ACCESS_LOST || hr == DXGI_ERROR_INVALID_CALL) {
        resetDxgi();
        if (!initDxgi()) return false;
        continue;
      }

      if (FAILED(hr) || !resource) {
        return false;
      }

      ComPtr<ID3D11Texture2D> desktopTex;
      hr = resource->QueryInterface(IID_PPV_ARGS(desktopTex.put()));
      if (FAILED(hr) || !desktopTex) {
        duplication_->ReleaseFrame();
        return false;
      }

      D3D11_TEXTURE2D_DESC desc{};
      desktopTex->GetDesc(&desc);
      int w = static_cast<int>(desc.Width);
      int h = static_cast<int>(desc.Height);

      if (!staging_ || stagingW_ != w || stagingH_ != h) {
        D3D11_TEXTURE2D_DESC sdesc = desc;
        sdesc.Usage = D3D11_USAGE_STAGING;
        sdesc.BindFlags = 0;
        sdesc.MiscFlags = 0;
        sdesc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
        sdesc.MipLevels = 1;
        sdesc.ArraySize = 1;
        sdesc.SampleDesc.Count = 1;
        sdesc.SampleDesc.Quality = 0;
        hr = device_->CreateTexture2D(&sdesc, nullptr, staging_.put());
        if (FAILED(hr) || !staging_) {
          duplication_->ReleaseFrame();
          return false;
        }
        stagingW_ = w;
        stagingH_ = h;
      }

      context_->CopyResource(staging_.get(), desktopTex.get());
      duplication_->ReleaseFrame();

      D3D11_MAPPED_SUBRESOURCE mapped{};
      hr = context_->Map(staging_.get(), 0, D3D11_MAP_READ, 0, &mapped);
      if (FAILED(hr)) {
        return false;
      }

      std::vector<uint8_t> png;
      bool ok = encodeBgraToPng(static_cast<const uint8_t*>(mapped.pData), w, h,
                                static_cast<int>(mapped.RowPitch), png);
      context_->Unmap(staging_.get(), 0);
      if (!ok) return false;

      lastDxgiPng_ = png;
      lastDxgiW_ = w;
      lastDxgiH_ = h;
      out.png = std::move(png);
      out.width = w;
      out.height = h;
      out.method = "dxgi";
      return true;
    }

    return false;
  }

  bool captureGdiDesktop(CapturedFrame& out, std::string* errOut) {
    int w = GetSystemMetrics(SM_CXSCREEN);
    int h = GetSystemMetrics(SM_CYSCREEN);
    if (w <= 0 || h <= 0) {
      if (errOut) *errOut = "GetSystemMetrics returned invalid screen size";
      return false;
    }

    HDC screenDc = GetDC(nullptr);
    if (!screenDc) {
      if (errOut) *errOut = "GetDC(nullptr) failed";
      return false;
    }

    HDC memDc = CreateCompatibleDC(screenDc);
    BITMAPINFO bmi{};
    bmi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
    bmi.bmiHeader.biWidth = w;
    bmi.bmiHeader.biHeight = -h;  // top-down
    bmi.bmiHeader.biPlanes = 1;
    bmi.bmiHeader.biBitCount = 32;
    bmi.bmiHeader.biCompression = BI_RGB;

    uint8_t* pixels = nullptr;
    HBITMAP dib = CreateDIBSection(memDc, &bmi, DIB_RGB_COLORS,
                                   reinterpret_cast<void**>(&pixels), nullptr, 0);
    if (!dib || !pixels) {
      DeleteDC(memDc);
      ReleaseDC(nullptr, screenDc);
      if (errOut) *errOut = "CreateDIBSection failed";
      return false;
    }

    HGDIOBJ oldObj = SelectObject(memDc, dib);
    // SRCCOPY without cursor overlay -> clean frame invariant preserved.
    BOOL bltOk = BitBlt(memDc, 0, 0, w, h, screenDc, 0, 0, SRCCOPY);
    GdiFlush();

    std::vector<uint8_t> png;
    bool ok = bltOk && encodeBgraToPng(pixels, w, h, w * 4, png, errOut);

    SelectObject(memDc, oldObj);
    DeleteObject(dib);
    DeleteDC(memDc);
    ReleaseDC(nullptr, screenDc);

    if (!ok) return false;
    out.png = std::move(png);
    out.width = w;
    out.height = h;
    out.method = "gdi_desktop";
    return true;
  }
};

// Parent-side fallback: captures an HWND (such as the offscreen MsRdpClient host window) via PrintWindow.
inline bool captureWindowToPng(HWND hwnd,
                               CapturedFrame& out,
                               std::string* errOut = nullptr) {
  if (!hwnd || !IsWindow(hwnd)) {
    if (errOut) *errOut = "Invalid window handle";
    return false;
  }
  RECT r{};
  if (!GetWindowRect(hwnd, &r)) {
    if (errOut) *errOut = "GetWindowRect failed";
    return false;
  }
  int w = r.right - r.left;
  int h = r.bottom - r.top;
  if (w < 8 || h < 8) {
    if (errOut) *errOut = "Window has empty bounds";
    return false;
  }

  HDC memDc = CreateCompatibleDC(nullptr);
  BITMAPINFO bmi{};
  bmi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
  bmi.bmiHeader.biWidth = w;
  bmi.bmiHeader.biHeight = -h;
  bmi.bmiHeader.biPlanes = 1;
  bmi.bmiHeader.biBitCount = 32;
  bmi.bmiHeader.biCompression = BI_RGB;

  uint8_t* pixels = nullptr;
  HBITMAP dib = CreateDIBSection(memDc, &bmi, DIB_RGB_COLORS,
                                 reinterpret_cast<void**>(&pixels), nullptr, 0);
  if (!dib || !pixels) {
    DeleteDC(memDc);
    if (errOut) *errOut = "CreateDIBSection failed";
    return false;
  }

  HGDIOBJ oldObj = SelectObject(memDc, dib);
  std::memset(pixels, 0, static_cast<size_t>(w) * static_cast<size_t>(h) * 4);
  BOOL printed = PrintWindow(hwnd, memDc, PW_RENDERFULLCONTENT);
  GdiFlush();

  std::vector<uint8_t> png;
  bool ok = printed && encodeBgraToPng(pixels, w, h, w * 4, png, errOut);

  SelectObject(memDc, oldObj);
  DeleteObject(dib);
  DeleteDC(memDc);

  if (!ok) return false;
  out.png = std::move(png);
  out.width = w;
  out.height = h;
  out.method = "rdp_window";
  return true;
}

}  // namespace eta_cs
