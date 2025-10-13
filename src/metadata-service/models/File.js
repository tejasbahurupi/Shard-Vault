// models/File.js
const mongoose = require("mongoose");

const chunkSchema = new mongoose.Schema(
  {
    chunkId: { type: String, required: true },
    partNumber: { type: Number, required: true },
    size: { type: Number, required: true },
    checksum: { type: String, required: true },
  },
  { _id: false }
);

const fileSchema = new mongoose.Schema(
  {
    fileId: { type: String, required: true, unique: true, index: true },
    filename: { type: String, required: true },
    size: { type: Number, required: true },
    mimeType: { type: String, required: true },
    status: {
      type: String,
      enum: ["PENDING", "COMPLETE", "FAILED"],
      default: "PENDING",
    },
    replicationFactor: { type: Number, default: 2 },
    // Array of URLs for the nodes chosen to store this file's chunks
    storageNodes: [{ type: String }],
    chunks: [chunkSchema],
  },
  { timestamps: true }
);

module.exports = mongoose.model("File", fileSchema);
