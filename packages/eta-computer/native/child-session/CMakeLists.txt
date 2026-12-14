cmake_minimum_required(VERSION 3.20)
project(eta_child_session_host LANGUAGES CXX)

if(NOT WIN32)
  message(FATAL_ERROR "eta-child-session-host only builds on Windows")
endif()

add_executable(eta-child-session-host
  main.cpp
  rdp_host.cpp
  session_agent.cpp
)

target_compile_features(eta-child-session-host PRIVATE cxx_std_20)
target_compile_definitions(eta-child-session-host PRIVATE UNICODE _UNICODE)

if(MSVC)
  target_compile_options(eta-child-session-host PRIVATE /W4 /EHsc /utf-8)
  target_include_directories(eta-child-session-host PRIVATE "$ENV{SystemRoot}/System32")
endif()

target_link_libraries(eta-child-session-host PRIVATE
  user32
  gdi32
  ole32
  oleaut32
  advapi32
  dwmapi
  d3d11
  dxgi
  windowscodecs
  wtsapi32
  taskschd
  uuid
)
