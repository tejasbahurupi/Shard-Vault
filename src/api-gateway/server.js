const express = require("express");
const axios = require("axios");
const cors = require("cors");
const helmet = require("helmet");
const compression = require("compression");
// No longer need uuid, using Node's built-in crypto module is better
const { PassThrough } = require("stream");

const app = express();
const PORT = process.env.PORT || 3000;

// --- Service Configuration ---
const METADATA_SERVICE_URL =
  process.env.METADATA_SERVICE_URL || "http://localhost:3001";

// --- Middleware ---
app.use(helmet());
app.use(cors());
app.use(compression());
app.use(express.json());

const rawBodyParser = express.raw({
  type: "application/octet-stream",
  limit: "10mb", // Example: 10MB limit per chunk
});

// --- API Routes ---

// ## File Metadata Routes (Unchanged) ##
app.get("/api/files", async (req, res) => {
  try {
    const response = await axios.get(`${METADATA_SERVICE_URL}/files`);
    res.json(response.data);
  } catch (error) {
    console.error("Error fetching files:", error);
    res.status(500).json({ error: "Could not fetch file list." });
  }
});

app.get("/api/files/:fileId", async (req, res) => {
  try {
    const response = await axios.get(
      `${METADATA_SERVICE_URL}/files/${req.params.fileId}`
    );
    res.json(response.data);
  } catch (error) {
    res
      .status(error.response?.status || 500)
      .json({ error: "Could not fetch file metadata." });
  }
});

// ## Scalable Upload Workflow ##

// STEP 1: Initiate Upload (Unchanged)
app.post("/api/files/initiate", async (req, res) => {
  try {
    const { filename, size, mimeType, replicationFactor = 3 } = req.body;
    if (!filename || !size || !mimeType) {
      return res
        .status(400)
        .json({ error: "filename, size, and mimeType are required." });
    }
    const response = await axios.post(
      `${METADATA_SERVICE_URL}/files/initiate`,
      {
        filename,
        size,
        mimeType,
        replicationFactor,
      }
    );
    res.status(201).json({ fileId: response.data.fileId });
  } catch (error) {
    console.error("Error initiating upload:", error.message);
    res.status(500).json({ error: "Could not initiate upload." });
  }
});

// ### ✨ CORRECTED AND FAULT-TOLERANT REPLICATION LOGIC ###
// STEP 2: Stream a Chunk to Replication Nodes
app.put(
  "/api/files/stream-chunk/:fileId/:partNumber",
  rawBodyParser,
  async (req, res) => {
    const { fileId, partNumber } = req.params;
    // Using Node's built-in crypto module for UUIDs is more modern and reliable
    const chunkId = require("crypto").randomUUID();

    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      return res.status(400).json({ error: "Chunk data is missing or empty." });
    }

    try {
      const nodesResponse = await axios.get(
        `${METADATA_SERVICE_URL}/files/${fileId}/nodes`
      );
      const storageNodes = nodesResponse.data.nodes;

      if (!storageNodes || storageNodes.length === 0) {
        return res
          .status(500)
          .json({ error: "No storage nodes configured for this file." });
      }

      // Define our quorum: at least 2 nodes must succeed for the write to be accepted.
      const MINIMUM_SUCCESSFUL_UPLOADS = 2;

      const uploadPromises = storageNodes.map((nodeUrl) => {
        const passThrough = new PassThrough();
        passThrough.end(req.body);

        console.log(
          `[Gateway] Attempting to stream chunk ${partNumber} (${chunkId}) to ${nodeUrl}`
        );
        return axios.put(`${nodeUrl}/chunks/${chunkId}`, passThrough, {
          headers: {
            "Content-Type": "application/octet-stream",
            "Content-Length": req.body.length,
          },
          // Add a timeout to fail faster if a node is unresponsive
          timeout: 5000,
        });
      });

      // Wait for all promises to finish, whether they succeed or fail.
      const results = await Promise.allSettled(uploadPromises);

      const successfulUploads = results.filter((r) => r.status === "fulfilled");
      const failedUploads = results.filter((r) => r.status === "rejected");

      console.log(
        `[Gateway] Chunk ${partNumber} results: ${successfulUploads.length} succeeded, ${failedUploads.length} failed.`
      );

      // Check if we met our minimum quorum for a successful write.
      if (successfulUploads.length < MINIMUM_SUCCESSFUL_UPLOADS) {
        throw new Error(
          `Upload failed: Only ${successfulUploads.length}/${storageNodes.length} nodes succeeded. Required: ${MINIMUM_SUCCESSFUL_UPLOADS}.`
        );
      }

      // Safely get the checksum from the first successful response.
      const firstSuccess = successfulUploads[0].value;
      if (!firstSuccess || !firstSuccess.data || !firstSuccess.data.checksum) {
        console.error(
          "[Gateway] CRITICAL: Invalid response structure from storage node.",
          firstSuccess
        );
        throw new Error("Invalid response from storage node.");
      }
      const checksum = firstSuccess.data.checksum;

      // The write is considered successful, so we notify the metadata service.
      await axios.post(
        `${METADATA_SERVICE_URL}/files/${fileId}/chunks/complete`,
        {
          chunkId,
          partNumber: parseInt(partNumber),
          size: req.body.length,
          checksum: checksum,
        }
      );

      res.status(200).json({
        message: `Chunk ${partNumber} uploaded to a quorum of nodes.`,
      });
    } catch (error) {
      console.error(
        `[Gateway] CRITICAL: Failed to replicate chunk ${partNumber} for file ${fileId}:`,
        error.message
      );
      res.status(500).json({
        error: `Failed to replicate chunk ${partNumber}. Not enough nodes were available.`,
      });
    }
  }
);

// STEP 3: Finalize Upload (Unchanged)
app.post("/api/files/complete/:fileId", async (req, res) => {
  try {
    await axios.post(
      `${METADATA_SERVICE_URL}/files/${req.params.fileId}/complete`
    );
    res.status(200).json({ message: "File upload completed successfully." });
  } catch (error) {
    res.status(500).json({ error: "Could not complete upload." });
  }
});

app.get("/api/files/:fileId/download", async (req, res) => {
  try {
    const { fileId } = req.params;
    const metadataResponse = await axios.get(
      `${METADATA_SERVICE_URL}/files/${fileId}`
    );
    const file = metadataResponse.data;

    if (
      file.status !== "COMPLETE" ||
      !file.chunks ||
      !file.chunks.length === 0
    ) {
      return res
        .status(404)
        .json({ error: "File is not ready or has no content." });
    }

    res.setHeader("Content-Type", file.mimeType);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${file.filename}"`
    );
    res.setHeader("Content-Length", file.size);

    // This Set will act as our "penalty box" for this specific download request.
    const badNodes = new Set();

    for (const chunk of file.chunks.sort(
      (a, b) => a.partNumber - b.partNumber
    )) {
      let chunkDownloaded = false;

      // Create a prioritized list of nodes to try for this chunk.
      // Healthy nodes first, then nodes that have failed before.
      const prioritizedNodes = [
        ...file.storageNodes.filter((url) => !badNodes.has(url)), // Good nodes
        ...file.storageNodes.filter((url) => badNodes.has(url)), // Bad nodes (last resort)
      ];

      for (const storageNodeUrl of prioritizedNodes) {
        try {
          console.log(
            `[Gateway] Attempting to stream chunk ${chunk.partNumber} from ${storageNodeUrl}`
          );

          const chunkResponse = await axios.get(
            `${storageNodeUrl}/chunks/${chunk.chunkId}`,
            {
              responseType: "stream",
              timeout: 3000, // Use a shorter timeout to fail faster
            }
          );

          await new Promise((resolve, reject) => {
            chunkResponse.data.pipe(res, { end: false });
            chunkResponse.data.on("end", resolve);
            chunkResponse.data.on("error", reject);
          });

          chunkDownloaded = true;
          console.log(
            `[Gateway] Successfully streamed chunk ${chunk.partNumber}.`
          );
          break; // Success! Move to the next chunk.
        } catch (err) {
          console.warn(
            `[Gateway] WARN: Failed to fetch from ${storageNodeUrl}. Adding to penalty box.`
          );
          // Add the failed node to our temporary blacklist.
          badNodes.add(storageNodeUrl);
        }
      }

      if (!chunkDownloaded) {
        throw new Error(
          `Could not download chunk ${chunk.partNumber}. All replicas are down.`
        );
      }
    }

    console.log(`[Gateway] Finished streaming all chunks for file: ${fileId}`);
    res.end();
  } catch (error) {
    console.error("Download error:", error.message);
    if (!res.headersSent) {
      res.status(500).json({ error: "Failed to download file." });
    }
  }
});

// ## Deletion Endpoint (Unchanged) ##
app.delete("/api/files/:fileId", async (req, res) => {
  try {
    await axios.delete(`${METADATA_SERVICE_URL}/files/${req.params.fileId}`);
    res.status(204).send();
  } catch (error) {
    res.status(500).json({ error: "Could not delete file." });
  }
});

// --- Health Check & Error Handling ---
app.get("/health", (req, res) => {
  res.json({ status: "healthy", version: "2.2-quorum-writes" });
});

app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: "Something went wrong!" });
});

app.listen(PORT, () => {
  console.log(`✅ API Gateway (Quorum Enabled v2.2) running on port ${PORT}`);
});
