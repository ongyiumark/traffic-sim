# 1. Minimum CMake version
cmake_minimum_required(VERSION 3.25)
project(traffic_server LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 23)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# 2. Locate installed gRPC & Protobuf libraries via pkg-config
find_package(PkgConfig REQUIRED)
pkg_check_modules(GRPC REQUIRED IMPORTED_TARGET grpc++)
pkg_check_modules(PROTOBUF REQUIRED IMPORTED_TARGET protobuf)

# 3. Generate C++ stubs from .proto into the build directory
set(PROTO_ROOT "${CMAKE_CURRENT_SOURCE_DIR}/../../contracts")
set(GEN_DIR "${CMAKE_CURRENT_BINARY_DIR}/generated")
file(MAKE_DIRECTORY "${GEN_DIR}")

execute_process(
    COMMAND protoc
     "--proto_path=${PROTO_ROOT}"
     "--cpp_out=${GEN_DIR}"
     "--grpc_out=${GEN_DIR}"
     --plugin=protoc-gen-grpc=/usr/bin/grpc_cpp_plugin
     traffic/v1/traffic.proto
    RESULT_VARIABLE PROTOC_RESULT
)
if (NOT PROTOC_RESULT EQUAL 0)
    message(FATAL_ERROR "protoc failed with exit code ${PROTOC_RESULT}")
endif()

#4. Declare the executable and all .cpp/.cc files to compile
add_executable(traffic_server
    src/main.cpp
    src/simulator.cpp
    "${GEN_DIR}/traffic/v1/traffic.pb.cc"
    "${GEN_DIR}/traffic/v1/traffic.grpc.pb.cc"
)

# 5. Tell the compiler where generated headers live, and link gRPC/Protobuf
target_include_directories(traffic_server PRIVATE "${GEN_DIR}")
target_link_libraries(traffic_server PRIVATE PkgConfig::GRPC PkgConfig::PROTOBUF)