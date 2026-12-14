const express = require("express");
const cors = require("cors");
require("dotenv").config();

const { connectDB } = require("./db");
const authRoutes = require("./routes/auth");
const menuRoutes = require("./routes/menu");
const orderRoutes = require("./routes/orders");
const adminRoutes = require("./routes/admin");
const { stripeRouter, handleStripeWebhook } = require("./routes/stripe");

const app = express();
const port = process.env.PORT || 5000;

app.use(
  cors({
    origin: ["http://localhost:3000", process.env.CLIENT_URL].filter(Boolean),
    credentials: true,
  })
);

// Stripe webhook needs raw body BEFORE express.json()
app.post("/api/stripe/webhook", express.raw({ type: "application/json" }), handleStripeWebhook);

app.use(express.json());

// Routes
app.use("/api/auth", authRoutes);
app.use("/api/menu", menuRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/stripe", stripeRouter);
app.use("/api/admin", adminRoutes);

app.get("/", (req, res) => {
  res.send("PizzaHub server is running");
});

// 404 handler for unknown API routes
app.use((req, res) => {
  res.status(404).json({ message: "API route not found" });
});

// Connect DB on startup
connectDB().catch((err) => console.error("DB connection error:", err.message));

if (process.env.NODE_ENV !== "production") {
  app.listen(port, () => {
    console.log(`PizzaHub server running on port ${port}`);
  });
}

module.exports = app;
