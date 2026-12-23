from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).with_name(".env"))

from main2 import app
from db import init_db
from ad_auth import router as ad_auth_router

init_db()
app.include_router(ad_auth_router)


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
