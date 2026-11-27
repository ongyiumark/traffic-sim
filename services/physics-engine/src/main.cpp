#include <cstdlib>
#include <iostream>
#include <string>
#include <memory>
#include <format>
#include <cmath>
#include <utility>

#include <grpcpp/grpcpp.h>
#include "traffic/v1/traffic.grpc.pb.h" 
#include "simulator.hpp"

// 1. Implement the generated Service base class
class TrafficServiceImp final : public traffic::v1::TrafficService::Service {
  static constexpr double DURATION_MAX_SEC = 3600.0; // protects Cloud Run memory/CPU
  static constexpr double DESIRED_SPEED_MAX_MPS = 60.0; // prevents divide-by-zero IDM
  static constexpr double REACTION_TIME_MAX_SEC = 10.0;
  static constexpr double MAX_ACCELERATION_MAX_MPS2 = 15.0; // prevents sqrt(a*b) == 0
  static constexpr double ARRIVAL_RATE_MAX = 5.0;
  static constexpr double SIGNAL_DURATION_MAX = 300.0;

  private:
    bool validate_positive_double(double x, double upper_limit) {
      return std::isfinite(x) && x > 0.0 && x <= upper_limit;
    }
    bool validate_nonnegative_double(double x, double upper_limit) {
      return std::isfinite(x) && x >= 0.0 && x <= upper_limit;
    }
    sim::SignalMode to_sim_signal_mode(const traffic::v1::SignalMode mode) {
      if (mode == traffic::v1::SignalMode::SIGNAL_MODE_FIXED_TIMER) { return sim::SignalMode::FixedTimer; }
      if (mode == traffic::v1::SignalMode::SIGNAL_MODE_ADAPTIVE) { return sim::SignalMode::Adaptive; }
      std::unreachable();
    }
    traffic::v1::TrafficLightState to_proto_light(const sim::LightState state) {
      if (state == sim::LightState::Red) { return traffic::v1::TrafficLightState::TRAFFIC_LIGHT_STATE_RED; }
      if (state == sim::LightState::Yellow) { return traffic::v1::TrafficLightState::TRAFFIC_LIGHT_STATE_YELLOW; }
      if (state == sim::LightState::Green) { return traffic::v1::TrafficLightState::TRAFFIC_LIGHT_STATE_GREEN; }
      std::unreachable();
    }

    bool validate(const traffic::v1::RunSimulationRequest* request, std::string& message) {
      bool is_valid = true;
      if (request->signal_mode() != traffic::v1::SignalMode::SIGNAL_MODE_FIXED_TIMER
          && request->signal_mode() != traffic::v1::SignalMode::SIGNAL_MODE_ADAPTIVE) {
        message += "Received invalid signal mode.\n";
        is_valid = false;
      }

      if (!validate_positive_double(request->duration_sec(), DURATION_MAX_SEC)) {
        message += std::format("Received invalid duration. It must be finite, positive, and at most {:.1f} seconds.\n", DURATION_MAX_SEC);
        is_valid = false;
      }
      if (!validate_positive_double(request->desired_speed_mps(), DESIRED_SPEED_MAX_MPS)) {
        message += std::format("Received invalid desired speed. It must be finite, positive, and at most {:.1f} mps.\n", DESIRED_SPEED_MAX_MPS);
        is_valid = false;
      }
      if (!validate_positive_double(request->reaction_time_sec(), REACTION_TIME_MAX_SEC)) {
        message += std::format("Received invalid reaction time. It must be finite, positive, and at most {:.1f} seconds.\n", REACTION_TIME_MAX_SEC);
        is_valid = false;
      }
      if (!validate_positive_double(request->max_acceleration_mps2(), MAX_ACCELERATION_MAX_MPS2)) {
        message += std::format("Received invalid max acceleration. It must be finite, positive, and at most {:.1f} mps2.\n", MAX_ACCELERATION_MAX_MPS2);
        is_valid = false;
      }

      // Arrival rates
      if (!request->has_arrival_rates()) {
        message += "Arrival rates are required.\n";
        is_valid = false;
      } else {
        const auto& rates = request->arrival_rates();
        if (!validate_nonnegative_double(rates.northbound(), ARRIVAL_RATE_MAX)) {
          message += std::format("Received invalid northbound arrival rate. It must be finite, non-negative, and at most {:.1f}.\n", ARRIVAL_RATE_MAX);
          is_valid = false;
        }
        if (!validate_nonnegative_double(rates.eastbound(), ARRIVAL_RATE_MAX)) {
          message += std::format("Received invalid eastbound arrival rate. It must be finite, non-negative, and at most {:.1f}.\n", ARRIVAL_RATE_MAX);
          is_valid = false;
        }
        if (!validate_nonnegative_double(rates.southbound(), ARRIVAL_RATE_MAX)) {
          message += std::format("Received invalid southbound arrival rate. It must be finite, non-negative, and at most {:.1f}.\n", ARRIVAL_RATE_MAX);
          is_valid = false;
        }
        if (!validate_nonnegative_double(rates.westbound(), ARRIVAL_RATE_MAX)) {
          message += std::format("Received invalid westbound arrival rate. It must be finite, non-negative, and at most {:.1f}.\n", ARRIVAL_RATE_MAX);
          is_valid = false;
        }
      }

      // Signal config
      if (!request->has_signal_config()) {
        message += "Signal config is required.\n";
        is_valid = false;
      }
      else {
        const auto& signal_config = request->signal_config();
        if (!validate_nonnegative_double(signal_config.green_duration_sec(), SIGNAL_DURATION_MAX)) {
          message += std::format("Received invalid green duration in signal config. It must be finite, non-negative, and at most {:.1f} seconds.\n", SIGNAL_DURATION_MAX);
          is_valid = false;
        }
        if (!validate_positive_double(signal_config.yellow_duration_sec(), SIGNAL_DURATION_MAX)) {
          message += std::format("Received invalid yellow duration in signal config. It must be finite, positive, and at most {:.1f} seconds.\n", SIGNAL_DURATION_MAX);
          is_valid = false;
        }
        if (!validate_nonnegative_double(signal_config.all_red_clearance_sec(), SIGNAL_DURATION_MAX)) {
          message += std::format("Received invalid all-red clearance in signal config. It must be finite, non-negative, and at most {:.1f} seconds.\n", SIGNAL_DURATION_MAX);
          is_valid = false;
        }
        if (!validate_nonnegative_double(signal_config.min_green_duration_sec(), SIGNAL_DURATION_MAX)) {
          message += std::format("Received invalid min green duration in signal config. It must be finite, non-negative, and at most {:.1f} seconds.\n", SIGNAL_DURATION_MAX);
          is_valid = false;
        }
        if (!validate_nonnegative_double(signal_config.max_green_duration_sec(), SIGNAL_DURATION_MAX)) {
          message += std::format("Received invalid max green duration in signal config. It must be finite, non-negative, and at most {:.1f} seconds.\n", SIGNAL_DURATION_MAX);
          is_valid = false;
        }

        if (request->signal_mode() == traffic::v1::SignalMode::SIGNAL_MODE_FIXED_TIMER && signal_config.green_duration_sec() <= 0.0) {
          message += "Fixed-timer mode must have a positive green duration.\n";
          is_valid = false;
        }
        if (request->signal_mode() == traffic::v1::SignalMode::SIGNAL_MODE_ADAPTIVE) {
          if (signal_config.min_green_duration_sec() <= 0) {
            message += "Adaptive mode must have a positive min green duration.\n";
            is_valid = false;
          }
          if (signal_config.min_green_duration_sec() > signal_config.max_green_duration_sec()) {
            message += "The min green duration must be at most the max green duration.\n";
            is_valid = false;
          }
        }
      }

      return is_valid;
    }

  public:
    grpc::Status RunSimulation(
        grpc::ServerContext* context,
        const traffic::v1::RunSimulationRequest* request,
        traffic::v1::RunSimulationResponse* response) override {
      // Validation
      std::string message = "";
      bool is_valid = validate(request, message);
      if (!is_valid) {
        return grpc::Status(grpc::StatusCode::INVALID_ARGUMENT, message);
      }

      std::cout << "Received request with seed=" << request->random_seed() << std::endl;
      const auto& rates = request->arrival_rates();
      const auto& signal_config = request->signal_config();

      sim::SimConfig sim_config = sim::SimConfig{
        .random_seed = request->random_seed(),
        .arrival_rates = {rates.northbound(), rates.eastbound(), rates.southbound(), rates.westbound()},
        .signal_mode = to_sim_signal_mode(request->signal_mode()),
        .signal_config = sim::SignalConfig{
          .green_duration_sec = signal_config.green_duration_sec(),
          .yellow_duration_sec = signal_config.yellow_duration_sec(),
          .all_red_clearance_sec = signal_config.all_red_clearance_sec(),
          .min_green_duration_sec = signal_config.min_green_duration_sec(),
          .max_green_duration_sec = signal_config.max_green_duration_sec()
        },
        .duration_sec = request->duration_sec(),
        .desired_speed_mps = request->desired_speed_mps(),
        .reaction_time_sec = request->reaction_time_sec(),
        .max_acceleration_mps2 = request->max_acceleration_mps2(),
        .record_trajectory = request->record_trajectory()
      };

      sim::SimResult sim_result = sim::run_simulation(sim_config);
      response->set_average_wait_time_sec(sim_result.average_wait_time_sec);
      response->set_throughput(sim_result.throughput);
      response->set_max_queue_length(sim_result.max_queue_length);

      response->mutable_queue_lengths()->Reserve(static_cast<int>(sim_result.queue_lengths.size()));
      for (std::uint32_t qlen : sim_result.queue_lengths) {
        response->add_queue_lengths(qlen);
      }

      response->mutable_vehicle_wait_times_sec()->Reserve(static_cast<int>(sim_result.vehicle_wait_times_sec.size()));
      for (float wait_times : sim_result.vehicle_wait_times_sec) {
        response->add_vehicle_wait_times_sec(wait_times);
      }
      
      response->mutable_trajectory_frames()->Reserve(static_cast<int>(sim_result.trajectory_frames.size()));
      for (const sim::TrajectoryFrame& sim_frame : sim_result.trajectory_frames) {
        auto* frame = response->add_trajectory_frames();
        frame->set_timestamp_ms(sim_frame.timestamp_ms);
        frame->set_ns_light_state(to_proto_light(sim_frame.ns_light));
        frame->set_ew_light_state(to_proto_light(sim_frame.ew_light));

        frame->mutable_vehicle_states()->Reserve(static_cast<int>(sim_frame.vehicle_states.size()));
        for (const sim::VehicleSnapshot& sim_vehicle_snapshot : sim_frame.vehicle_states) {
          auto* vehicle_state = frame->add_vehicle_states();
          vehicle_state->set_vehicle_id(sim_vehicle_snapshot.id);
          vehicle_state->set_position_x(sim_vehicle_snapshot.position[0]);
          vehicle_state->set_position_y(sim_vehicle_snapshot.position[1]);
          vehicle_state->set_heading_rad(sim_vehicle_snapshot.heading_rad);
          vehicle_state->set_speed(sim_vehicle_snapshot.speed);
          vehicle_state->set_acceleration(sim_vehicle_snapshot.acceleration);
        }
      }

      return grpc::Status::OK;
    }
};


int main() {
  // 2. Read PORT from env (default locally to 50051)
  const char* port_env = std::getenv("PORT");
  const std::string port = (port_env != nullptr) ? port_env : "50051";
  const std::string server_address = "0.0.0.0:" + port;

  TrafficServiceImp service;

  // 3. Configure and start the HTTP/2 gRPC server
  grpc::ServerBuilder builder;
  builder.AddListeningPort(server_address, grpc::InsecureServerCredentials());
  builder.RegisterService(&service);

  std::unique_ptr<grpc::Server> server(builder.BuildAndStart());
  if (!server) {
    std::cerr << "Failed to start server on " << server_address << std::endl;
    return 1;
  }

  std::cout << "TrafficService listening on " << server_address << std::endl;

  // 4. Block forever handling incoming RPC on gRPC's thread pool
  server->Wait();
  return 0;
}