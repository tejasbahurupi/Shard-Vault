// index.js (Metadata Service)
const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const helmet = require("helmet");
const compression = require("compression");
const axios = require("axios"); // For orchestrating deletions
const File = require("./models/File");

const app = express();
const PORT = process.env.PORT || 3001;

// --- Middleware ---
app.use(helmet());
app.use(cors());
app.use(compression());
app.use(express.json());

// --- Storage Node Management (MOVED HERE FROM GATEWAY) ---
let STORAGE_NODES = (
  process.env.STORAGE_NODES || "http://localhost:3002,http://localhost:3003"
)
  .split(",")
  .map((url, index) => ({
    id: `node${index + 1}`,
    url,
    isUp: true, // Assume up at start
    lastChecked: Date.now(),
  }));

// Health check function
const checkNodeHealth = async (node) => {
  try {
    // Storage nodes should have a /health endpoint
    await axios.get(`${node.url}/health`, { timeout: 2000 });
    if (!node.isUp) console.log(`[Health Check] Node ${node.url} is back UP.`);
    node.isUp = true;
  } catch (error) {
    if (node.isUp) console.warn(`[Health Check] Node ${node.url} is DOWN.`);
    node.isUp = false;
  }
  node.lastChecked = Date.now();
};

// Periodically check the health of all nodes
setInterval(() => {
  console.log("[Health Check] Running scheduled health checks...");
  STORAGE_NODES.forEach(checkNodeHealth);
}, 30000); // Check every 30 seconds

// Helper function to select healthy nodes for a new file
function selectStorageNodes(replicationFactor) {
  const healthyNodes = STORAGE_NODES.filter((n) => n.isUp);
  if (healthyNodes.length < replicationFactor) {
    throw new Error(
      "Not enough healthy storage nodes to meet replication factor."
    );
  }
  // Simple selection: shuffle and pick the first N nodes
  return healthyNodes
    .sort(() => 0.5 - Math.random())
    .slice(0, replicationFactor);
}

// --- MongoDB Connection ---
const MONGODB_URI =
  process.env.MONGODB_URI || "mongodb://localhost:27017/dfs-metadata";

mongoose
  .connect(MONGODB_URI)
  .then(() => console.log("Successfully connected to MongoDB"))
  .catch((err) => console.error("MongoDB connection error:", err));

// --- NEW API ROUTES FOR STREAMING WORKFLOW ---

// STEP 1: Initiate an upload
app.post("/files/initiate", async (req, res) => {
  try {
    const { filename, size, mimeType, replicationFactor = 2 } = req.body;

    // Select storage nodes for this file
    const selectedNodes = selectStorageNodes(replicationFactor);
    const nodeUrls = selectedNodes.map((n) => n.url);

    const file = new File({
      fileId: require("crypto").randomUUID(), // Use crypto.randomUUID()
      filename,
      size,
      mimeType,
      replicationFactor,
      storageNodes: nodeUrls,
      status: "PENDING",
    });

    await file.save();
    console.log(
      `[Initiate] New file registered: ${file.fileId} -> Nodes: ${nodeUrls.join(
        ", "
      )}`
    );
    res.status(201).json({ fileId: file.fileId });
  } catch (error) {
    console.error("[Initiate] Error:", error.message);
    res.status(500).json({ error: error.message });
  }
});

// For the Gateway: Get the designated nodes for a file
app.get("/files/:fileId/nodes", async (req, res) => {
  try {
    const file = await File.findOne({ fileId: req.params.fileId });
    if (!file) return res.status(404).json({ error: "File not found" });

    res.json({ nodes: file.storageNodes });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// STEP 2.5: Confirm a chunk has been uploaded
app.post("/files/:fileId/chunks/complete", async (req, res) => {
  try {
    const { fileId } = req.params;
    const { chunkId, partNumber, size, checksum } = req.body;

    const result = await File.updateOne(
      { fileId: fileId },
      { $push: { chunks: { chunkId, partNumber, size, checksum } } }
    );

    if (result.matchedCount === 0)
      return res.status(404).json({ error: "File not found" });

    console.log(
      `[Chunk Complete] Chunk ${partNumber} for file ${fileId} recorded.`
    );
    res.status(200).json({ message: "Chunk recorded" });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// STEP 3: Finalize the file upload
app.post("/files/:fileId/complete", async (req, res) => {
  try {
    const { fileId } = req.params;
    const result = await File.updateOne(
      { fileId },
      { $set: { status: "COMPLETE" } }
    );

    if (result.matchedCount === 0)
      return res.status(404).json({ error: "File not found" });

    console.log(`[Complete] File ${fileId} marked as COMPLETE.`);
    res.status(200).json({ message: "File finalized successfully." });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// --- Standard CRUD and Listing ---

app.get("/files", async (req, res) => {
  try {
    const files = await File.find().sort({ createdAt: -1 });
    res.json(files);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get("/files/:fileId", async (req, res) => {
  try {
    const file = await File.findOne({ fileId: req.params.fileId });
    if (!file) return res.status(404).json({ error: "File not found" });
    res.json(file);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.delete("/files/:fileId", async (req, res) => {
  try {
    const file = await File.findOne({ fileId: req.params.fileId });
    if (!file) return res.status(404).json({ error: "File not found" });

    // Orchestrate deletion of chunks from storage nodes
    const deletePromises = file.chunks.flatMap((chunk) =>
      file.storageNodes.map((nodeUrl) =>
        axios.delete(`${nodeUrl}/chunks/${chunk.chunkId}`).catch((err) => {
          // Log errors but don't fail the whole process if a node is down
          console.error(
            `Failed to delete chunk ${chunk.chunkId} from ${nodeUrl}: ${err.message}`
          );
        })
      )
    );
    await Promise.all(deletePromises);

    // Delete the metadata record
    await File.deleteOne({ fileId: req.params.fileId });

    console.log(`[Delete] Deleted file ${req.params.fileId} and its chunks.`);
    res.status(204).send();
  } catch (error) {
    console.error("[Delete] Error:", error.message);
    res.status(500).json({ error: error.message });
  }
});

// --- Health Check for the Service Itself ---
app.get("/health", (req, res) => {
  res.json({
    status: "healthy",
    mongoState: mongoose.STATES[mongoose.connection.readyState],
  });
});

app.listen(PORT, () => {
  console.log(`✅ Metadata service (v2) running on port ${PORT}`);
  // Run initial health check on startup
  STORAGE_NODES.forEach(checkNodeHealth);
});
