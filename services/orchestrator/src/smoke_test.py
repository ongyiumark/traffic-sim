import asyncio
from monte_carlo import run_monte_carlo, MonteCarloConfig

async def main() -> None:
    summary, replay = await run_monte_carlo(MonteCarloConfig(), "localhost:50051")

    print(summary)
    print(f"Replay Length: {len(replay['trajectory_frames'])}")

if __name__ == '__main__':
    asyncio.run(main())