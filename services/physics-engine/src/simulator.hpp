#ifndef SIMULATOR_H
#define SIMULATOR_H

#include <cstdint>
#include <array>
#include <vector>

namespace sim {
  enum class Direction : std::uint8_t {
    North,
    East,
    South,
    West
  };

  enum class SignalMode : std::uint8_t {
    FixedTimer,
    Adaptive
  };

  enum class LightState : std::uint8_t {
    Red,
    Yellow,
    Green
  };

  struct SignalConfig {
    double green_duration_sec = 25.0;
    double yellow_duration_sec = 3.0;
    double all_red_clearance_sec = 1.0;
    double min_green_duration_sec = 10.0;
    double max_green_duration_sec = 45.0;
  };

  struct SimConfig {
    std::uint64_t random_seed = 42;
    std::array<double, 4> arrival_rates = {0.2, 0.2, 0.2, 0.2}; 
    SignalMode signal_mode = SignalMode::FixedTimer;
    SignalConfig signal_config = {};
    double duration_sec = 120.0;
    double desired_speed_mps = 13.9;
    double reaction_time_sec = 1.5;
    double max_acceleration_mps2 = 2.0;
    bool record_trajectory = false;
  };

  struct VehicleSnapshot {
    std::uint32_t id = 0;
    std::array<float, 2> position = {0.0f, 0.0f};
    float heading_rad = 0.0f;
    float speed = 0.0f;
    float acceleration = 0.0f;
  };

  struct TrajectoryFrame {
    std::uint64_t timestamp_ms = 0;
    LightState ns_light = LightState::Red;
    LightState ew_light = LightState::Red;
    std::vector<VehicleSnapshot> vehicle_states = {};
  };

  struct SimResult {
    double average_wait_time_sec = 0.0;
    std::uint32_t throughput = 0;
    std::uint32_t max_queue_length = 0;
    std::vector<std::uint32_t> queue_lengths = {};
    std::vector<float> vehicle_wait_times_sec = {};
    std::vector<TrajectoryFrame> trajectory_frames = {};
  };

  [[nodiscard]] SimResult run_simulation(const SimConfig& config);
}

#endif // SIMULATOR_H