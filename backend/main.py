import os
import json
from typing import Literal
from fastapi import FastAPI, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from google import genai
from google.genai import types

class ChatRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=4000)
    course_code: str = Field(default="GENERAL", max_length=20)
    mode: Literal["explain", "quiz"] = "explain"

app = FastAPI()

client = genai.Client(api_key=os.environ.get("GEMINI_API_KEY"))

async def stream_study_response(request: ChatRequest):
    system_instruction = (
        f"You are an expert university tutor for {request.course_code}. "
        + (
            "Explain the concept clearly with concise examples."
            if request.mode == "explain"
            else "Generate 3 exam-style practice questions with answers hidden at the bottom."
        )
    )

    try:
        # client.aio runs asynchronously so FastAPI never blocks
        response = await client.aio.models.generate_content_stream(
            model="gemini-2.5-flash",
            contents=request.prompt,
            config=types.GenerateContentConfig(
                system_instruction=system_instruction,
                temperature=0.4,
            ),
        )
        async for chunk in response:
            if chunk.text:
                payload = json.dumps({"token": chunk.text})
                yield f"data: {payload}\n\n"
        yield "data: [DONE]\n\n"
    except Exception as e:
        error_payload = json.dumps({"error": str(e)})
        yield f"data: {error_payload}\n\n"

@app.post("/chat/stream")
async def chat_stream(request: ChatRequest):
    if not os.environ.get("GEMINI_API_KEY"):
        raise HTTPException(status_code=500, detail="GEMINI_API_KEY environment variable not set")

    return StreamingResponse(
        stream_study_response(request),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )