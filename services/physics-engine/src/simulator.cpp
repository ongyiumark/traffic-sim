#include "simulator.hpp"
#include <numbers>
#include <utility>
#include <optional>
#include <algorithm>
#include <cmath>
#include <random>
#include <limits>

namespace {
  constexpr double LANE_SPAWN = -100.0;
  constexpr double LANE_STOP_LINE = -8.0;
  constexpr double LANE_EXIT = 100.0;
  constexpr double LANE_OFFSET = 2.0;

  constexpr double VEHICLE_LENGTH = 4.5; // meters
  constexpr double MIN_GAP = 2.0; // $s_0$, minimum bumper-to-bumper distance
  constexpr double COMFORTABLE_DECEL = 3.0; // $b$, comfortable deceleration
  constexpr double MAX_BRAKING_DECEL = -9.0;

  struct Vehicle {
    std::uint32_t id = 0;
    double lane_pos = LANE_SPAWN;
    double speed = 0.0;
    double acceleration = 0.0;
    double wait_time_sec = 0.0;
    bool crossed_stop_line = false;
  };

  struct Pose2D {
    float x = 0.0f;
    float y = 0.0f;
    float heading_rad = 0.0f;
  };

  struct Obstacle {
    double net_gap = 0.0;
    double speed = 0.0;
  };

  [[nodiscard]] constexpr Pose2D to_world_pose(sim::Direction dir, double lane_pos) noexcept {
    const auto pos = static_cast<float>(lane_pos);
    constexpr auto offset = static_cast<float>(LANE_OFFSET);
    constexpr auto PI = std::numbers::pi_v<float>;

    switch (dir) {
      case sim::Direction::North:
        return {offset, pos, PI/2};
      case sim::Direction::East:
        return {pos, -offset, 0.0f};
      case sim::Direction::South:
        return {-offset, -pos, -PI/2};
      case sim::Direction::West:
        return {-pos, offset, PI};
    }

    std::unreachable();
  }

  [[nodiscard]] double compute_idm_accel(
      double speed,
      const sim::SimConfig& config,
      std::optional<Obstacle> obstacle) {
    
    const double speed_ratio = speed/config.desired_speed_mps;
    const double free_term = 1.0 - speed_ratio*speed_ratio*speed_ratio*speed_ratio;

    double interaction_term = 0.0;
    if (obstacle.has_value()) {
      const double v = speed;
      const double dv = speed - obstacle->speed;

      const double T = config.reaction_time_sec;
      const double a = config.max_acceleration_mps2;
      constexpr double b = COMFORTABLE_DECEL;
      constexpr double s0 = MIN_GAP;

      const double desired_dynamic_gap = s0 + std::max(0.0, v*T + v*dv/(std::sqrt(a*b)*2.0));
      const double s = std::max(obstacle->net_gap, 0.1);
      const double gap_ratio = desired_dynamic_gap/s;
      interaction_term = gap_ratio*gap_ratio;
    }

    const double accel = config.max_acceleration_mps2*(free_term - interaction_term);
    return std::clamp(accel, MAX_BRAKING_DECEL, config.max_acceleration_mps2);
  }

  struct SignalController {
    enum class Phase {
      NSGreen,
      NSYellow,
      AllRedToEW,
      EWGreen,
      EWYellow,
      AllRedToNS
    };

    Phase phase = Phase::NSGreen;
    std::uint64_t phase_elapsed_ms = 0;
    sim::SignalMode signal_mode = sim::SignalMode::FixedTimer;
    sim::SignalConfig config = {};

    [[nodiscard]] constexpr sim::LightState ns_light() const noexcept {
      switch (phase) {
        case Phase::NSGreen:
          return sim::LightState::Green;
        case Phase::NSYellow:
          return sim::LightState::Yellow;
        case Phase::AllRedToEW:
          return sim::LightState::Red;
        case Phase::EWGreen:
          return sim::LightState::Red;
        case Phase::EWYellow:
          return sim::LightState::Red;
        case Phase::AllRedToNS:
          return sim::LightState::Red;
      }

      std::unreachable();
    }

    [[nodiscard]] constexpr sim::LightState ew_light() const noexcept {
      switch (phase) {
        case Phase::NSGreen:
          return sim::LightState::Red;
        case Phase::NSYellow:
          return sim::LightState::Red;
        case Phase::AllRedToEW:
          return sim::LightState::Red;
        case Phase::EWGreen:
          return sim::LightState::Green;
        case Phase::EWYellow:
          return sim::LightState::Yellow;
        case Phase::AllRedToNS:
          return sim::LightState::Red;
      }

      std::unreachable();
    }

    [[nodiscard]] constexpr sim::LightState light_for(sim::Direction dir) const noexcept {
      switch(dir) {
        case sim::Direction::North:
        case sim::Direction::South:
          return ns_light();
        case sim::Direction::East:
        case sim::Direction::West:
          return ew_light();
      }

      std::unreachable();
    }

    void update_phase() {
      phase_elapsed_ms = 0;

      switch (phase) {
        case Phase::NSGreen:
          phase = Phase::NSYellow;
          return;
        case Phase::NSYellow:
          phase = Phase::AllRedToEW;
          return;
        case Phase::AllRedToEW:
          phase = Phase::EWGreen;
          return;
        case Phase::EWGreen:
          phase = Phase::EWYellow;
          return;
        case Phase::EWYellow:
          phase = Phase::AllRedToNS;
          return;
        case Phase::AllRedToNS:
          phase = Phase::NSGreen;
          return;
      }

      std::unreachable();
    }

    void update(std::uint64_t dt_ms, bool ns_demand, bool ew_demand) {
      phase_elapsed_ms += dt_ms;
      bool should_switch = false;
      switch (phase) {
        case Phase::NSGreen:
        case Phase::EWGreen:
          if (signal_mode == sim::SignalMode::FixedTimer 
              && phase_elapsed_ms >= config.green_duration_sec * 1000.0) {
            should_switch = true;
          }
          if (signal_mode == sim::SignalMode::Adaptive 
              && phase_elapsed_ms >= config.max_green_duration_sec * 1000.0) {
            should_switch = true;
          }
          if (signal_mode == sim::SignalMode::Adaptive 
              && phase_elapsed_ms >= config.min_green_duration_sec * 1000.0) {
            if (phase == Phase::NSGreen && !ns_demand && ew_demand) {
              should_switch = true;
            }
            if (phase == Phase::EWGreen && !ew_demand && ns_demand) {
              should_switch = true;
            }
          }
          break;
        case Phase::NSYellow:
        case Phase::EWYellow:
          if (phase_elapsed_ms >= config.yellow_duration_sec * 1000.0) {
            should_switch = true;
          }
          break;
        case Phase::AllRedToNS:
        case Phase::AllRedToEW:
          if (phase_elapsed_ms >= config.all_red_clearance_sec * 1000.0) {
            should_switch = true;
          }
          break;
      }

      if (should_switch) {
        update_phase();
      }
    }
  };
}

sim::SimResult sim::run_simulation(const sim::SimConfig& config) {
  sim::SimResult result;
  std::array<std::vector<Vehicle>, 4> lanes; // front is oldest, back is newest
  std::mt19937_64 rng(config.random_seed);
  std::uint32_t next_vehicle_id = 1;
  std::uint64_t t_ms = 0;

  std::array<double, 4> next_spawn_time;
  for (int d = 0; d < 4; d++) {
    double rate = config.arrival_rates[d];
    if (rate > 0) {
      std::exponential_distribution<double> exp_dist(rate);
      next_spawn_time[d] = exp_dist(rng);
    } else {
      next_spawn_time[d] = std::numeric_limits<double>::infinity(); 
    }
  }

  SignalController signal_controller;
  signal_controller.signal_mode = config.signal_mode;
  signal_controller.config = config.signal_config;

  const std::uint64_t dt_ms = 100;
  const double dt = static_cast<double>(dt_ms)/1000.0;
  const std::uint64_t total_steps = static_cast<std::uint64_t>(std::llround(config.duration_sec * 1000.0)) / dt_ms;

  // Pre-allocate vectors
  result.queue_lengths.reserve(total_steps/10);
  if (config.record_trajectory) {
    result.trajectory_frames.reserve(total_steps/2);
  }

  for (std::uint64_t step = 0; step < total_steps; step++) {
    bool ns_demand = false;
    bool ew_demand = false;
    for (std::uint8_t d = 0; d < 4; d++) {
      sim::Direction dir = static_cast<sim::Direction>(d);
      for (std::size_t i = 0; i < lanes[d].size(); i++) {
        double pos = lanes[d][i].lane_pos;
        if (pos >= LANE_STOP_LINE - 30.0 && pos <= LANE_STOP_LINE) {
            if (dir == sim::Direction::North || dir == sim::Direction::South) {
              ns_demand = true;
            }
            if (dir == sim::Direction::East || dir == sim::Direction::West) {
              ew_demand = true;
            }
        }
      }
    }

    // Update phase
    t_ms += dt_ms;
    signal_controller.update(dt_ms, ns_demand, ew_demand);

    for (std::uint8_t d = 0; d < 4; d++) {
      // Spawn vehicles
      while(t_ms >= next_spawn_time[d] * 1000.0) {
        double rate = config.arrival_rates[d];
        if (rate > 0) {
          std::exponential_distribution<double> exp_dist(rate);
          next_spawn_time[d] += exp_dist(rng);
        }

        if (lanes[d].empty() || lanes[d].back().lane_pos > LANE_SPAWN + VEHICLE_LENGTH + MIN_GAP) {
          lanes[d].push_back(Vehicle{
            .id = next_vehicle_id++, 
            .lane_pos = LANE_SPAWN, 
            .speed = config.desired_speed_mps * 0.8
          });
        }
      }

      // Calculate accelerations
      for (std::size_t i = 0; i < lanes[d].size(); i++) {
        double gap = std::numeric_limits<double>::infinity();
        double speed = 0.0;
        
        if (i > 0) {
          double cgap = lanes[d][i-1].lane_pos - lanes[d][i].lane_pos - VEHICLE_LENGTH;
          if (cgap < gap) {
            gap = cgap;
            speed = lanes[d][i-1].speed;
          }
        }

        if (signal_controller.light_for(static_cast<sim::Direction>(d)) != sim::LightState::Green
            && lanes[d][i].lane_pos < LANE_STOP_LINE) {
          double cgap = LANE_STOP_LINE - lanes[d][i].lane_pos;
          if (cgap < gap) {
            gap = cgap;
            speed = 0.0;
          }
        }

        std::optional<Obstacle> obstacle;
        if (std::isfinite(gap)) {
          obstacle.emplace(gap, speed);
        }
        lanes[d][i].acceleration = compute_idm_accel(lanes[d][i].speed, config, obstacle);
      }

      // Integrate and Metrics
      for (std::size_t i = 0; i < lanes[d].size(); i++) {
        Vehicle& v = lanes[d][i];
        v.speed = std::max(0.0, v.speed + v.acceleration*dt);
        v.lane_pos += v.speed*dt;
        if (v.lane_pos <= LANE_STOP_LINE && v.speed < 0.5) {
          v.wait_time_sec += dt;
        }

        if (v.lane_pos >= LANE_STOP_LINE && !v.crossed_stop_line) {
          result.throughput++;
          v.crossed_stop_line = true;
        }
      }

      // Cleanup
      std::erase_if(lanes[d], [&result](Vehicle& v) {
        if (v.lane_pos > LANE_EXIT) {
          result.vehicle_wait_times_sec.push_back(static_cast<float>(v.wait_time_sec));
          return true;
        }
        return false;
      });
    }

    std::uint32_t queue_cnt = 0;
    for (std::uint8_t d = 0; d < 4; d++) {
      queue_cnt += static_cast<std::uint32_t>(std::count_if(lanes[d].begin(), lanes[d].end(), [](const Vehicle &v) {
        return v.lane_pos < LANE_STOP_LINE && v.speed < 0.5;
      }));
    }
    result.max_queue_length = std::max(result.max_queue_length, queue_cnt);

    if (step > 0 && (step + 1) % 10 == 0) {
      result.queue_lengths.push_back(queue_cnt);
    }

    if (config.record_trajectory && step % 2 == 0) {
      std::vector<VehicleSnapshot> vehicle_states;
      std::uint64_t vehicle_cnt = 0;
      for (std::uint8_t d = 0; d < 4; d++) { vehicle_cnt += static_cast<std::uint64_t>(lanes[d].size()); }
      vehicle_states.reserve(vehicle_cnt);

      for (std::uint8_t d = 0; d < 4; d++) {
        for (std::size_t i = 0; i < lanes[d].size(); i++) {
          Vehicle &v = lanes[d][i];
          auto [x, y, heading_rad] = to_world_pose(static_cast<sim::Direction>(d), v.lane_pos);
          vehicle_states.push_back(sim::VehicleSnapshot{
              .id = v.id, 
              .position = {x, y},
              .heading_rad = heading_rad,
              .speed = static_cast<float>(v.speed),
              .acceleration = static_cast<float>(v.acceleration)});
        }
      }

      result.trajectory_frames.push_back(sim::TrajectoryFrame{
        .timestamp_ms = t_ms, 
        .ns_light = signal_controller.light_for(sim::Direction::North), 
        .ew_light = signal_controller.light_for(sim::Direction::East),
        .vehicle_states = std::move(vehicle_states)
      });
    }
  }

  for (std::uint8_t  d = 0; d < 4; d++) {
    for (std::size_t i = 0; i < lanes[d].size(); i++) {
      if (lanes[d][i].crossed_stop_line || lanes[d][i].wait_time_sec > 0.0) {
        result.vehicle_wait_times_sec.push_back(static_cast<float>(lanes[d][i].wait_time_sec));
      }
    }
  }
  double total_wait_time = 0;
  if (!result.vehicle_wait_times_sec.empty()) {
    for (std::size_t i = 0; i < result.vehicle_wait_times_sec.size(); i++) {
      total_wait_time += result.vehicle_wait_times_sec[i];
    }
    result.average_wait_time_sec = total_wait_time/static_cast<double>(result.vehicle_wait_times_sec.size());
  }
  
  return result;
}