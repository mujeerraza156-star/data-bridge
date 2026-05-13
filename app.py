from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse
import os
import uuid
import secrets
import shutil
from typing import Optional, List
import time

app = FastAPI()

# Configuration
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
UPLOAD_DIR = os.path.join(BASE_DIR, "uploads")
STATIC_DIR = os.path.join(BASE_DIR, "static")

if not os.path.exists(UPLOAD_DIR):
    os.makedirs(UPLOAD_DIR)

# In-memory database (reset on restart)
# In a real app, use Redis or SQLite
rooms = {}

@app.post("/api/create-room")
async def create_room():
    room_id = secrets.token_urlsafe(6).upper().replace("_", "X").replace("-", "Y")
    rooms[room_id] = {
        "room_id": room_id,
        "text": "",
        "files": [],
        "created_at": time.time()
    }
    return {"room_id": room_id}

@app.get("/api/room/{room_id}")
async def get_room(room_id: str):
    if room_id not in rooms:
        return JSONResponse(status_code=404, content={"detail": "Room not found"})
    return rooms[room_id]

@app.post("/api/room/{room_id}/text")
async def update_text(room_id: str, text: str = Form(...)):
    if room_id not in rooms:
        raise HTTPException(status_code=404, detail="Room not found")
    rooms[room_id]["text"] = text
    return {"status": "success"}

@app.post("/api/room/{room_id}/upload")
async def upload_file(room_id: str, file: UploadFile = File(...)):
    if room_id not in rooms:
        raise HTTPException(status_code=404, detail="Room not found")
    
    file_id = str(uuid.uuid4())
    filename = file.filename
    # Secure filename
    safe_filename = "".join([c for c in filename if c.isalnum() or c in "._- "]).strip()
    file_path = os.path.join(UPLOAD_DIR, f"{file_id}_{safe_filename}")
    
    with open(file_path, "wb") as buffer:
        shutil.copyfileobj(file.file, buffer)
    
    file_info = {
        "id": file_id,
        "name": filename,
        "size": os.path.getsize(file_path),
        "type": file.content_type,
        "timestamp": time.time()
    }
    rooms[room_id]["files"].append(file_info)
    
    return {"status": "success", "file": file_info}

@app.delete("/api/room/{room_id}/file/{file_id}")
async def delete_file(room_id: str, file_id: str):
    if room_id not in rooms:
        raise HTTPException(status_code=404, detail="Room not found")
    
    target_file_index = -1
    for i, f in enumerate(rooms[room_id]["files"]):
        if f["id"] == file_id:
            target_file_index = i
            break
    
    if target_file_index == -1:
        raise HTTPException(status_code=404, detail="File not found")
    
    target_file = rooms[room_id]["files"][target_file_index]
    safe_filename = "".join([c for c in target_file["name"] if c.isalnum() or c in "._- "]).strip()
    file_path = os.path.join(UPLOAD_DIR, f"{file_id}_{safe_filename}")
    
    # Remove from disk if it exists
    try:
        if os.path.exists(file_path):
            os.remove(file_path)
    except Exception as e:
        print(f"Error deleting file from disk: {e}")
    
    # Remove from list
    rooms[room_id]["files"].pop(target_file_index)
    
    return {"status": "success"}

@app.get("/api/download/{room_id}/{file_id}")
async def download_file(room_id: str, file_id: str):
    if room_id not in rooms:
        raise HTTPException(status_code=404, detail="Room not found")
    
    target_file = None
    for f in rooms[room_id]["files"]:
        if f["id"] == file_id:
            target_file = f
            break
    
    if not target_file:
        raise HTTPException(status_code=404, detail="File not found")
    
    safe_filename = "".join([c for c in target_file["name"] if c.isalnum() or c in "._- "]).strip()
    file_path = os.path.join(UPLOAD_DIR, f"{file_id}_{safe_filename}")
    
    if not os.path.exists(file_path):
        raise HTTPException(status_code=404, detail="File not found on disk")
        
    return FileResponse(file_path, filename=target_file["name"])

# Mount static files last
app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
