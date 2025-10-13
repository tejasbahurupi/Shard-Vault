import { useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { useDropzone } from "react-dropzone";
import {
  Box,
  Typography,
  Paper,
  Button,
  LinearProgress,
  Alert,
  Card,
  CardContent,
  Grid,
} from "@mui/material";
import {
  CloudUpload as CloudUploadIcon,
  CheckCircle as CheckCircleIcon,
  Error as ErrorIcon,
} from "@mui/icons-material";
import api from "../api"; // Assuming your axios instance is configured here
import { toast } from "react-toastify";

// Define the chunk size (e.g., 5MB). This should match or be less than the server's limit.
const CHUNK_SIZE = 5 * 1024 * 1024;

function FileUpload() {
  const navigate = useNavigate();
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStatus, setUploadStatus] = useState("idle"); // idle, uploading, success, error
  const [uploadedFile, setUploadedFile] = useState(null);
  const [error, setError] = useState(null);

  // ### REVISED onDrop FUNCTION ###
  const onDrop = useCallback(
    async (acceptedFiles) => {
      if (acceptedFiles.length === 0) return;

      const file = acceptedFiles[0];
      setUploadStatus("uploading");
      setUploadProgress(0);
      setError(null);
      setUploadedFile({ name: file.name, size: file.size, fileId: null }); // Set preliminary file info

      let fileId = null;

      try {
        // STEP 1: Initiate the upload to get a fileId
        console.log("Step 1: Initiating upload...");
        const initResponse = await api.post("/files/initiate", {
          filename: file.name,
          size: file.size,
          mimeType: file.type,
        });

        fileId = initResponse.data.fileId;
        console.log(`Upload initiated with fileId: ${fileId}`);
        setUploadedFile((prev) => ({ ...prev, fileId })); // Update state with the received fileId

        // STEP 2: Slice the file and upload chunks in a loop
        const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
        console.log(`Total chunks to upload: ${totalChunks}`);

        for (let partNumber = 1; partNumber <= totalChunks; partNumber++) {
          const start = (partNumber - 1) * CHUNK_SIZE;
          const end = start + CHUNK_SIZE;
          const chunk = file.slice(start, end);

          console.log(`Uploading chunk ${partNumber}/${totalChunks}...`);

          // Send the raw chunk data. NO FormData.
          await api.put(`/files/stream-chunk/${fileId}/${partNumber}`, chunk, {
            headers: {
              "Content-Type": "application/octet-stream",
            },
          });

          // Update progress after each successful chunk upload
          const currentProgress = Math.round((partNumber / totalChunks) * 100);
          setUploadProgress(currentProgress);
        }

        // STEP 3: Complete the upload
        console.log("Step 3: Completing upload...");
        await api.post(`/files/complete/${fileId}`);

        // Finalize the UI
        setUploadStatus("success");
        toast.success("File uploaded successfully!");
      } catch (err) {
        console.error("Upload process failed:", err);
        setError(
          err.response?.data?.error ||
            "An unexpected error occurred during upload."
        );
        setUploadStatus("error");
        toast.error("File upload failed.");
      }
    },
    [] // No dependencies needed for this version
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    multiple: false,
  });

  const handleViewFile = () => {
    if (uploadedFile?.fileId) {
      navigate(`/files/${uploadedFile.fileId}`);
    }
  };

  const handleUploadAnother = () => {
    setUploadStatus("idle");
    setUploadProgress(0);
    setUploadedFile(null);
    setError(null);
  };

  return (
    <Box>
      <Typography variant="h4" component="h1" gutterBottom>
        Upload File
      </Typography>

      <Grid container spacing={3}>
        <Grid item xs={12} md={8}>
          {/* Dropzone UI remains the same */}
          <Paper
            {...getRootProps()}
            sx={{
              p: 3,
              textAlign: "center",
              backgroundColor: isDragActive
                ? "rgba(25, 118, 210, 0.08)"
                : "white",
              border: "2px dashed",
              borderColor: isDragActive ? "primary.main" : "grey.300",
              cursor: uploadStatus === "uploading" ? "not-allowed" : "pointer",
              opacity: uploadStatus === "uploading" ? 0.6 : 1,
              transition: "all 0.2s ease",
              "&:hover": {
                backgroundColor: "rgba(25, 118, 210, 0.04)",
                borderColor: "primary.main",
              },
            }}>
            <input
              {...getInputProps()}
              disabled={uploadStatus === "uploading"}
            />
            <CloudUploadIcon
              sx={{ fontSize: 60, color: "primary.main", mb: 2 }}
            />
            <Typography variant="h6" gutterBottom>
              {isDragActive
                ? "Drop the file here"
                : "Drag and drop a file here, or click to select"}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Large files are uploaded in chunks for reliability.
            </Typography>
          </Paper>

          {/* Progress Bar and Error UI remain the same */}
          {uploadStatus === "uploading" && uploadedFile && (
            <Box sx={{ mt: 3 }}>
              <Typography variant="body2" gutterBottom>
                Uploading: {uploadedFile.name}
              </Typography>
              <LinearProgress
                variant="determinate"
                value={uploadProgress}
                sx={{ height: 8, borderRadius: 4 }}
              />
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                {uploadProgress}%
              </Typography>
            </Box>
          )}

          {error && (
            <Alert severity="error" sx={{ mt: 3 }}>
              {error}
            </Alert>
          )}
        </Grid>

        {/* Status Card UI remains the same */}
        <Grid item xs={12} md={4}>
          <Card>
            <CardContent>
              <Typography variant="h6" gutterBottom>
                Upload Status
              </Typography>

              {uploadStatus === "idle" && (
                <Typography variant="body2" color="text.secondary">
                  No file selected
                </Typography>
              )}

              {/* Added a state for when upload is in progress */}
              {uploadStatus === "uploading" && (
                <Typography variant="body2" color="text.secondary">
                  Upload in progress...
                </Typography>
              )}

              {uploadStatus === "success" && uploadedFile && (
                <Box>
                  <Box sx={{ display: "flex", alignItems: "center", mb: 2 }}>
                    <CheckCircleIcon color="success" sx={{ mr: 1 }} />
                    <Typography variant="body1">Upload Complete</Typography>
                  </Box>
                  <Typography variant="body2" gutterBottom>
                    File: {uploadedFile.name}
                  </Typography>
                  <Typography
                    variant="body2"
                    color="text.secondary"
                    gutterBottom>
                    Size: {(uploadedFile.size / 1024 / 1024).toFixed(2)} MB
                  </Typography>
                  <Box sx={{ mt: 2 }}>
                    <Button
                      variant="contained"
                      fullWidth
                      onClick={handleViewFile}
                      sx={{ mb: 1 }}
                      disabled={!uploadedFile.fileId}>
                      View File
                    </Button>
                    <Button
                      variant="outlined"
                      fullWidth
                      onClick={handleUploadAnother}>
                      Upload Another
                    </Button>
                  </Box>
                </Box>
              )}

              {uploadStatus === "error" && (
                <Box>
                  <Box sx={{ display: "flex", alignItems: "center", mb: 2 }}>
                    <ErrorIcon color="error" sx={{ mr: 1 }} />
                    <Typography variant="body1">Upload Failed</Typography>
                  </Box>
                  <Button
                    variant="outlined"
                    fullWidth
                    onClick={handleUploadAnother}
                    sx={{ mt: 2 }}>
                    Try Again
                  </Button>
                </Box>
              )}
            </CardContent>
          </Card>
        </Grid>
      </Grid>
    </Box>
  );
}

export default FileUpload;
