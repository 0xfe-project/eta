#pragma once

#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <map>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace eta_cs {

// ---------------------------------------------------------------------------
// RAII Win32 Handle & COM Pointer
// ---------------------------------------------------------------------------

struct UniqueHandle {
  HANDLE h = nullptr;

  UniqueHandle() = default;
  explicit UniqueHandle(HANDLE handle) : h(handle) {}
  ~UniqueHandle() { reset(); }

  UniqueHandle(const UniqueHandle&) = delete;
  UniqueHandle& operator=(const UniqueHandle&) = delete;

  UniqueHandle(UniqueHandle&& other) noexcept : h(other.h) { other.h = nullptr; }
  UniqueHandle& operator=(UniqueHandle&& other) noexcept {
    if (this != &other) {
      reset();
      h = other.h;
      other.h = nullptr;
    }
    return *this;
  }

  void reset(HANDLE next = nullptr) {
    if (h != nullptr && h != INVALID_HANDLE_VALUE) {
      CloseHandle(h);
    }
    h = next;
  }

  bool valid() const { return h != nullptr && h != INVALID_HANDLE_VALUE; }
  HANDLE get() const { return h; }
  HANDLE release() {
    HANDLE out = h;
    h = nullptr;
    return out;
  }
};

template <typename T>
class ComPtr {
 public:
  ComPtr() = default;
  explicit ComPtr(T* p) : ptr_(p) {}
  ComPtr(const ComPtr& other) : ptr_(other.ptr_) {
    if (ptr_) ptr_->AddRef();
  }
  ComPtr(ComPtr&& other) noexcept : ptr_(other.ptr_) { other.ptr_ = nullptr; }
  ~ComPtr() { reset(); }

  ComPtr& operator=(const ComPtr& other) {
    if (this != &other) {
      reset();
      ptr_ = other.ptr_;
      if (ptr_) ptr_->AddRef();
    }
    return *this;
  }

  ComPtr& operator=(ComPtr&& other) noexcept {
    if (this != &other) {
      reset();
      ptr_ = other.ptr_;
      other.ptr_ = nullptr;
    }
    return *this;
  }

  void reset(T* next = nullptr) {
    if (ptr_) ptr_->Release();
    ptr_ = next;
  }

  T* get() const { return ptr_; }
  T* operator->() const { return ptr_; }
  T** put() {
    reset();
    return &ptr_;
  }
  void** put_void() {
    reset();
    return reinterpret_cast<void**>(&ptr_);
  }
  explicit operator bool() const { return ptr_ != nullptr; }

 private:
  T* ptr_ = nullptr;
};

// ---------------------------------------------------------------------------
// UTF-8 <-> UTF-16 & Base64 helpers
// ---------------------------------------------------------------------------

inline std::wstring utf8ToWide(const std::string& utf8) {
  if (utf8.empty()) return {};
  int len = MultiByteToWideChar(
      CP_UTF8, 0, utf8.data(), static_cast<int>(utf8.size()), nullptr, 0);
  if (len <= 0) return {};
  std::wstring out(static_cast<size_t>(len), L'\0');
  MultiByteToWideChar(
      CP_UTF8, 0, utf8.data(), static_cast<int>(utf8.size()), out.data(), len);
  return out;
}

inline std::string wideToUtf8(const std::wstring& wide) {
  if (wide.empty()) return {};
  int len = WideCharToMultiByte(
      CP_UTF8, 0, wide.data(), static_cast<int>(wide.size()), nullptr, 0,
      nullptr, nullptr);
  if (len <= 0) return {};
  std::string out(static_cast<size_t>(len), '\0');
  WideCharToMultiByte(
      CP_UTF8, 0, wide.data(), static_cast<int>(wide.size()), out.data(), len,
      nullptr, nullptr);
  return out;
}

inline std::string base64Encode(const uint8_t* data, size_t size) {
  static constexpr char kAlphabet[] =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string out;
  out.reserve(((size + 2) / 3) * 4);
  size_t i = 0;
  while (i + 2 < size) {
    uint32_t v = (static_cast<uint32_t>(data[i]) << 16) |
                 (static_cast<uint32_t>(data[i + 1]) << 8) |
                 static_cast<uint32_t>(data[i + 2]);
    out.push_back(kAlphabet[(v >> 18) & 0x3F]);
    out.push_back(kAlphabet[(v >> 12) & 0x3F]);
    out.push_back(kAlphabet[(v >> 6) & 0x3F]);
    out.push_back(kAlphabet[v & 0x3F]);
    i += 3;
  }
  if (i < size) {
    uint32_t v = static_cast<uint32_t>(data[i]) << 16;
    if (i + 1 < size) v |= static_cast<uint32_t>(data[i + 1]) << 8;
    out.push_back(kAlphabet[(v >> 18) & 0x3F]);
    out.push_back(kAlphabet[(v >> 12) & 0x3F]);
    out.push_back((i + 1 < size) ? kAlphabet[(v >> 6) & 0x3F] : '=');
    out.push_back('=');
  }
  return out;
}

inline std::string formatHexPtr(uint64_t value) {
  char buf[32];
  std::snprintf(buf, sizeof(buf), "0x%llx",
                static_cast<unsigned long long>(value));
  return std::string(buf);
}

inline uint64_t parseHwndValue(const std::string& raw) {
  if (raw.empty()) return 0;
  try {
    return std::stoull(raw, nullptr, 0);
  } catch (...) {
    return 0;
  }
}

// ---------------------------------------------------------------------------
// Minimal strict RFC-8259 JSON value, parser, and serializer
// ---------------------------------------------------------------------------

class Json {
 public:
  enum class Type { Null, Bool, Number, String, Array, Object };

  using Array = std::vector<Json>;
  using Object = std::map<std::string, Json>;

  Json() : type_(Type::Null) {}
  Json(std::nullptr_t) : type_(Type::Null) {}
  Json(bool b) : type_(Type::Bool), boolVal_(b) {}
  Json(int v) : type_(Type::Number), numVal_(static_cast<double>(v)) {}
  Json(int64_t v) : type_(Type::Number), numVal_(static_cast<double>(v)) {}
  Json(uint32_t v) : type_(Type::Number), numVal_(static_cast<double>(v)) {}
  Json(uint64_t v) : type_(Type::Number), numVal_(static_cast<double>(v)) {}
  Json(double v) : type_(Type::Number), numVal_(v) {}
  Json(const char* s) : type_(Type::String), strVal_(s ? s : "") {}
  Json(std::string s) : type_(Type::String), strVal_(std::move(s)) {}
  Json(Array a) : type_(Type::Array), arrVal_(std::move(a)) {}
  Json(Object o) : type_(Type::Object), objVal_(std::move(o)) {}

  static Json object() { return Json(Object{}); }
  static Json array() { return Json(Array{}); }

  Type type() const { return type_; }
  bool isNull() const { return type_ == Type::Null; }
  bool isBool() const { return type_ == Type::Bool; }
  bool isNumber() const { return type_ == Type::Number; }
  bool isString() const { return type_ == Type::String; }
  bool isArray() const { return type_ == Type::Array; }
  bool isObject() const { return type_ == Type::Object; }

  bool asBool(bool fallback = false) const {
    return isBool() ? boolVal_ : fallback;
  }
  double asDouble(double fallback = 0.0) const {
    return isNumber() ? numVal_ : fallback;
  }
  int asInt(int fallback = 0) const {
    return isNumber() ? static_cast<int>(std::llround(numVal_)) : fallback;
  }
  int64_t asInt64(int64_t fallback = 0) const {
    return isNumber() ? static_cast<int64_t>(std::llround(numVal_)) : fallback;
  }
  uint64_t asUInt64(uint64_t fallback = 0) const {
    return isNumber() && numVal_ >= 0.0 ? static_cast<uint64_t>(numVal_)
                                        : fallback;
  }
  const std::string& asString() const {
    static const std::string kEmpty;
    return isString() ? strVal_ : kEmpty;
  }
  const Array& asArray() const {
    static const Array kEmpty;
    return isArray() ? arrVal_ : kEmpty;
  }
  const Object& asObject() const {
    static const Object kEmpty;
    return isObject() ? objVal_ : kEmpty;
  }

  Json& operator[](const std::string& key) {
    if (type_ != Type::Object) {
      type_ = Type::Object;
      objVal_.clear();
    }
    return objVal_[key];
  }

  bool has(const std::string& key) const {
    return isObject() && objVal_.find(key) != objVal_.end();
  }

  const Json& get(const std::string& key) const {
    static const Json kNull;
    if (!isObject()) return kNull;
    auto it = objVal_.find(key);
    return it == objVal_.end() ? kNull : it->second;
  }

  void push(Json item) {
    if (type_ != Type::Array) {
      type_ = Type::Array;
      arrVal_.clear();
    }
    arrVal_.push_back(std::move(item));
  }

  std::string dump() const {
    std::string out;
    dumpInto(out);
    return out;
  }

  static bool parse(const std::string& text, Json& out, std::string* err = nullptr) {
    size_t pos = 0;
    auto skipWs = [&]() {
      while (pos < text.size() &&
             (text[pos] == ' ' || text[pos] == '\t' || text[pos] == '\r' ||
              text[pos] == '\n')) {
        ++pos;
      }
    };
    try {
      skipWs();
      out = parseValue(text, pos);
      skipWs();
      if (pos != text.size()) {
        if (err) *err = "Trailing characters after JSON value";
        return false;
      }
      return true;
    } catch (const std::exception& ex) {
      if (err) *err = ex.what();
      return false;
    }
  }

 private:
  Type type_ = Type::Null;
  bool boolVal_ = false;
  double numVal_ = 0.0;
  std::string strVal_;
  Array arrVal_;
  Object objVal_;

  static void appendEscapedString(std::string& out, const std::string& s) {
    out.push_back('"');
    for (unsigned char c : s) {
      switch (c) {
        case '"': out += "\\\""; break;
        case '\\': out += "\\\\"; break;
        case '\b': out += "\\b"; break;
        case '\f': out += "\\f"; break;
        case '\n': out += "\\n"; break;
        case '\r': out += "\\r"; break;
        case '\t': out += "\\t"; break;
        default:
          if (c < 0x20) {
            char buf[8];
            std::snprintf(buf, sizeof(buf), "\\u%04x", static_cast<unsigned>(c));
            out += buf;
          } else {
            out.push_back(static_cast<char>(c));
          }
      }
    }
    out.push_back('"');
  }

  void dumpInto(std::string& out) const {
    switch (type_) {
      case Type::Null:
        out += "null";
        break;
      case Type::Bool:
        out += boolVal_ ? "true" : "false";
        break;
      case Type::Number: {
        if (!std::isfinite(numVal_)) {
          out += "null";
        } else if (std::floor(numVal_) == numVal_ &&
                   std::abs(numVal_) < 9007199254740992.0) {
          char buf[64];
          std::snprintf(buf, sizeof(buf), "%lld",
                        static_cast<long long>(numVal_));
          out += buf;
        } else {
          char buf[64];
          std::snprintf(buf, sizeof(buf), "%.17g", numVal_);
          out += buf;
        }
        break;
      }
      case Type::String:
        appendEscapedString(out, strVal_);
        break;
      case Type::Array:
        out.push_back('[');
        for (size_t i = 0; i < arrVal_.size(); ++i) {
          if (i > 0) out.push_back(',');
          arrVal_[i].dumpInto(out);
        }
        out.push_back(']');
        break;
      case Type::Object:
        out.push_back('{');
        bool first = true;
        for (const auto& [k, v] : objVal_) {
          if (!first) out.push_back(',');
          first = false;
          appendEscapedString(out, k);
          out.push_back(':');
          v.dumpInto(out);
        }
        out.push_back('}');
        break;
    }
  }

  static void skipWs(const std::string& s, size_t& pos) {
    while (pos < s.size() &&
           (s[pos] == ' ' || s[pos] == '\t' || s[pos] == '\r' ||
            s[pos] == '\n')) {
      ++pos;
    }
  }

  static uint32_t parseHex4(const std::string& s, size_t& pos) {
    if (pos + 4 > s.size()) throw std::runtime_error("Truncated unicode escape");
    uint32_t v = 0;
    for (int i = 0; i < 4; ++i) {
      char c = s[pos++];
      v <<= 4;
      if (c >= '0' && c <= '9') v |= static_cast<uint32_t>(c - '0');
      else if (c >= 'a' && c <= 'f') v |= static_cast<uint32_t>(10 + c - 'a');
      else if (c >= 'A' && c <= 'F') v |= static_cast<uint32_t>(10 + c - 'A');
      else throw std::runtime_error("Invalid hex in unicode escape");
    }
    return v;
  }

  static void appendUtf8Codepoint(std::string& out, uint32_t cp) {
    if (cp <= 0x7F) {
      out.push_back(static_cast<char>(cp));
    } else if (cp <= 0x7FF) {
      out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
      out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
    } else if (cp <= 0xFFFF) {
      out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
      out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
      out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
    } else {
      out.push_back(static_cast<char>(0xF0 | (cp >> 18)));
      out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
      out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
      out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
    }
  }

  static std::string parseString(const std::string& s, size_t& pos) {
    if (pos >= s.size() || s[pos] != '"') {
      throw std::runtime_error("Expected '\"'");
    }
    ++pos;
    std::string out;
    while (pos < s.size()) {
      char c = s[pos++];
      if (c == '"') return out;
      if (c == '\\') {
        if (pos >= s.size()) throw std::runtime_error("Unterminated escape");
        char e = s[pos++];
        switch (e) {
          case '"': out.push_back('"'); break;
          case '\\': out.push_back('\\'); break;
          case '/': out.push_back('/'); break;
          case 'b': out.push_back('\b'); break;
          case 'f': out.push_back('\f'); break;
          case 'n': out.push_back('\n'); break;
          case 'r': out.push_back('\r'); break;
          case 't': out.push_back('\t'); break;
          case 'u': {
            uint32_t cp = parseHex4(s, pos);
            if (cp >= 0xD800 && cp <= 0xDBFF && pos + 6 <= s.size() &&
                s[pos] == '\\' && s[pos + 1] == 'u') {
              pos += 2;
              uint32_t low = parseHex4(s, pos);
              if (low >= 0xDC00 && low <= 0xDFFF) {
                cp = 0x10000 + (((cp - 0xD800) << 10) | (low - 0xDC00));
              }
            }
            appendUtf8Codepoint(out, cp);
            break;
          }
          default:
            throw std::runtime_error("Invalid escape sequence");
        }
      } else {
        out.push_back(c);
      }
    }
    throw std::runtime_error("Unterminated string");
  }

  static Json parseValue(const std::string& s, size_t& pos) {
    skipWs(s, pos);
    if (pos >= s.size()) throw std::runtime_error("Unexpected end of JSON");
    char c = s[pos];
    if (c == '"') return Json(parseString(s, pos));
    if (c == '{') {
      ++pos;
      Object obj;
      skipWs(s, pos);
      if (pos < s.size() && s[pos] == '}') {
        ++pos;
        return Json(std::move(obj));
      }
      while (true) {
        skipWs(s, pos);
        std::string key = parseString(s, pos);
        skipWs(s, pos);
        if (pos >= s.size() || s[pos] != ':') {
          throw std::runtime_error("Expected ':'");
        }
        ++pos;
        obj[std::move(key)] = parseValue(s, pos);
        skipWs(s, pos);
        if (pos >= s.size()) throw std::runtime_error("Unterminated object");
        if (s[pos] == '}') {
          ++pos;
          return Json(std::move(obj));
        }
        if (s[pos] != ',') throw std::runtime_error("Expected ',' or '}'");
        ++pos;
      }
    }
    if (c == '[') {
      ++pos;
      Array arr;
      skipWs(s, pos);
      if (pos < s.size() && s[pos] == ']') {
        ++pos;
        return Json(std::move(arr));
      }
      while (true) {
        arr.push_back(parseValue(s, pos));
        skipWs(s, pos);
        if (pos >= s.size()) throw std::runtime_error("Unterminated array");
        if (s[pos] == ']') {
          ++pos;
          return Json(std::move(arr));
        }
        if (s[pos] != ',') throw std::runtime_error("Expected ',' or ']'");
        ++pos;
      }
    }
    if (s.compare(pos, 4, "true") == 0) {
      pos += 4;
      return Json(true);
    }
    if (s.compare(pos, 5, "false") == 0) {
      pos += 5;
      return Json(false);
    }
    if (s.compare(pos, 4, "null") == 0) {
      pos += 4;
      return Json(nullptr);
    }
    if (c == '-' || (c >= '0' && c <= '9')) {
      size_t start = pos;
      if (s[pos] == '-') ++pos;
      while (pos < s.size() && s[pos] >= '0' && s[pos] <= '9') ++pos;
      if (pos < s.size() && s[pos] == '.') {
        ++pos;
        while (pos < s.size() && s[pos] >= '0' && s[pos] <= '9') ++pos;
      }
      if (pos < s.size() && (s[pos] == 'e' || s[pos] == 'E')) {
        ++pos;
        if (pos < s.size() && (s[pos] == '+' || s[pos] == '-')) ++pos;
        while (pos < s.size() && s[pos] >= '0' && s[pos] <= '9') ++pos;
      }
      double num = std::stod(s.substr(start, pos - start));
      return Json(num);
    }
    throw std::runtime_error("Unexpected character in JSON");
  }
};

// ---------------------------------------------------------------------------
// Pipe / stream JSON-Line framing helpers
// ---------------------------------------------------------------------------

inline bool writePipeLine(HANDLE hPipe, const std::string& jsonLine) {
  std::string payload = jsonLine;
  payload.push_back('\n');
  size_t total = 0;
  while (total < payload.size()) {
    DWORD written = 0;
    DWORD chunk = static_cast<DWORD>(
        std::min<size_t>(payload.size() - total, 65536));
    if (!WriteFile(hPipe, payload.data() + total, chunk, &written, nullptr)) {
      return false;
    }
    if (written == 0) return false;
    total += written;
  }
  return true;
}

inline bool readPipeLine(HANDLE hPipe, std::string& buffer, std::string& outLine) {
  while (true) {
    size_t nl = buffer.find('\n');
    if (nl != std::string::npos) {
      outLine = buffer.substr(0, nl);
      if (!outLine.empty() && outLine.back() == '\r') outLine.pop_back();
      buffer.erase(0, nl + 1);
      return true;
    }
    char chunk[8192];
    DWORD read = 0;
    if (!ReadFile(hPipe, chunk, sizeof(chunk), &read, nullptr) || read == 0) {
      return false;
    }
    buffer.append(chunk, read);
  }
}

}  // namespace eta_cs
