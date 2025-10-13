// index.js (Storage Node Service)
const express = require("express");
const fs = require("fs").promises;
const path = require("path");
const cors = require("cors");
const helmet = require("helmet");
const compression = require("compression");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3002;
const STORAGE_PATH =
  process.env.STORAGE_PATH || path.join(__dirname, "uploads");

// Ensure storage directory exists on startup
fs.mkdir(STORAGE_PATH, { recursive: true }).catch(console.error);

// --- Middleware ---
app.use(helmet());
app.use(cors());
app.use(compression());

// This is the key change: Use express.raw() to handle the raw binary stream.
// It will place the data in a Buffer on req.body.
app.use(
  express.raw({
    type: "application/octet-stream",
    limit: "10mb", // Set a limit slightly larger than your CHUNK_SIZE
  })
);

// --- API Routes ---

// 1. UPLOAD: Store a chunk sent as a raw binary stream
app.put("/chunks/:chunkId", async (req, res) => {
  const { chunkId } = req.params;
  const filePath = path.join(STORAGE_PATH, chunkId);

  // The raw binary data is in req.body as a Buffer
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    return res.status(400).json({ error: "Chunk data is missing or empty." });
  }

  try {
    // Write the buffer directly to the final destination file
    await fs.writeFile(filePath, req.body);

    // Calculate a checksum from the buffer (faster than re-reading the file)
    const checksum = crypto.createHash("md5").update(req.body).digest("hex");

    console.log(`[Storage] Stored chunk ${chunkId} (${req.body.length} bytes)`);

    res.status(201).json({
      message: "Chunk stored successfully",
      chunkId: chunkId,
      checksum: checksum,
    });
  } catch (error) {
    console.error(`[Storage] Error storing chunk ${chunkId}:`, error);
    res.status(500).json({ error: "Failed to store chunk." });
  }
});

// 2. DOWNLOAD: Retrieve a chunk and stream it back
app.get("/chunks/:chunkId", async (req, res) => {
  const { chunkId } = req.params;
  const chunkPath = path.join(STORAGE_PATH, chunkId);

  try {
    // Check if file exists before creating a stream
    const stats = await fs.stat(chunkPath);

    res.setHeader("Content-Length", stats.size);
    res.setHeader("Content-Type", "application/octet-stream");

    // Create a read stream and pipe it to the response
    const readStream = require("fs").createReadStream(chunkPath);
    readStream.pipe(res);
  } catch (error) {
    if (error.code === "ENOENT") {
      console.error(`[Storage] Chunk not found: ${chunkId}`);
      return res.status(404).json({ error: "Chunk not found" });
    }
    console.error(`[Storage] Error retrieving chunk ${chunkId}:`, error);
    res.status(500).json({ error: "Could not retrieve chunk." });
  }
});

// 3. DELETE: Remove a chunk from disk
app.delete("/chunks/:chunkId", async (req, res) => {
  const { chunkId } = req.params;
  const chunkPath = path.join(STORAGE_PATH, chunkId);

  try {
    await fs.unlink(chunkPath);
    console.log(`[Storage] Deleted chunk ${chunkId}`);
    res.status(204).send();
  } catch (error) {
    if (error.code === "ENOENT") {
      // If the file is already gone, it's not an error. The goal is achieved.
      return res.status(404).json({ error: "Chunk not found" });
    }
    console.error(`[Storage] Error deleting chunk ${chunkId}:`, error);
    res.status(500).json({ error: "Could not delete chunk." });
  }
});

// 4. HEALTH CHECK: For the metadata service to monitor this node
app.get("/health", (req, res) => {
  // In a real app, you might also check disk space here
  res.status(200).json({ status: "healthy" });
});

// --- Start Server ---
app.listen(PORT, () => {
  console.log(`✅ Storage node service running on port ${PORT}`);
});
