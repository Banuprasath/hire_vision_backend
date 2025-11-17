const express = require("express");
const path = require("path");
require("dotenv").config();

const app = express();
const PORT = process.env.PORT || 8080;

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static("views"));

// Routes
app.use("/api", require("./routes/index"));

// Serve HTML files
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "views", "home.html"));
});

app.get("/interview/:sessionId", (req, res) => {
  res.sendFile(path.join(__dirname, "views", "interview.html"));
});

app.get("/ats", (req, res) => {
  res.sendFile(path.join(__dirname, "views", "ats.html"));
});

app.listen(PORT, () => {
  console.log(`🚀 HireVision server running on http://localhost:${PORT}`);
});