import asyncio

from app.db.mongo import mongo
from app.services.seed_service import reset_and_seed_demo_data


async def main() -> None:
    await mongo.connect()
    try:
        result = await reset_and_seed_demo_data()
        print(f"Seed complete: {result}")
    finally:
        await mongo.close()


if __name__ == "__main__":
    asyncio.run(main())
