import axios from "axios";

// Create an axios instance with configurable base URL
// Priority: window.__API_BASE_URL__ (injected), then env var, then default to API gateway container port
const defaultBaseUrl =
  process.env.REACT_APP_API_BASE_URL || "http://localhost:3000/api";

export const api = axios.create({
  baseURL: defaultBaseUrl,
  // Allow large payloads
  maxContentLength: Infinity,
  maxBodyLength: Infinity,
});

export default api;
