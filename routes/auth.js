const express = require("express");
const jwt = require("jsonwebtoken");
const { ObjectId } = require("mongodb");
const { connectDB } = require("../db");
const { verifyToken } = require("../middleware/auth");

const router = express.Router();

// Issue JWT token for a Better Auth logged-in user
router.post("/jwt", async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ message: "Email is required" });
    }

    const db = await connectDB();
    const users = db.collection("users");
    const user = await users.findOne({ email: email.toLowerCase() }) || await users.findOne({ email });

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    if (user.isBlocked) {
      return res.status(403).json({ message: "Your account is blocked" });
    }

    // Ensure default fields exist for new users (e.g. Google OAuth)
    const updates = {};
    if (!user.role) updates.role = "customer";
    if (user.isBlocked === undefined) updates.isBlocked = false;
    if (!user.subscriptionPlan) updates.subscriptionPlan = "free";
    if (Object.keys(updates).length > 0) {
      await users.updateOne({ _id: user._id }, { $set: updates });
    }

    const role = user.role || "customer";
    const token = jwt.sign(
      { userId: user._id.toString(), email: user.email, role },
      process.env.JWT_SECRET,
      { expiresIn: "7d" }
    );

    res.json({
      token,
      user: {
        _id: user._id.toString(),
        name: user.name,
        email: user.email,
        image: user.image || "",
        role,
        businessName: user.businessName || "",
        subscriptionPlan: user.subscriptionPlan || "free",
        subscriptionExpiresAt: user.subscriptionExpiresAt || null,
      },
    });
  } catch (err) {
    res.status(500).json({ message: "Failed to generate token" });
  }
});

// Get current logged-in user's full profile
router.get("/me", verifyToken, async (req, res) => {
  try {
    const db = await connectDB();
    const user = await db.collection("users").findOne({ _id: new ObjectId(req.user.userId) });
    if (!user) return res.status(404).json({ message: "User not found" });

    res.json({
      _id: user._id.toString(),
      name: user.name,
      email: user.email,
      image: user.image || "",
      role: user.role || "customer",
      businessName: user.businessName || "",
      subscriptionPlan: user.subscriptionPlan || "free",
      subscriptionExpiresAt: user.subscriptionExpiresAt || null,
    });
  } catch (err) {
    res.status(500).json({ message: "Failed to load profile" });
  }
});

// Update profile (cannot change role, subscriptionPlan, or isBlocked)
router.patch("/profile", verifyToken, async (req, res) => {
  try {
    const { name, image, businessName } = req.body;
    const updateDoc = {};

    if (name && name.trim()) updateDoc.name = name.trim();
    if (image !== undefined) updateDoc.image = image.trim();
    if (req.user.role === "vendor" && businessName !== undefined) {
      updateDoc.businessName = businessName.trim();
    }

    if (Object.keys(updateDoc).length === 0) {
      return res.status(400).json({ message: "No valid fields to update" });
    }

    const db = await connectDB();
    await db.collection("users").updateOne(
      { _id: new ObjectId(req.user.userId) },
      { $set: updateDoc }
    );

    const updated = await db.collection("users").findOne({ _id: new ObjectId(req.user.userId) });
    res.json({
      message: "Profile updated successfully",
      user: {
        _id: updated._id.toString(),
        name: updated.name,
        email: updated.email,
        image: updated.image || "",
        role: updated.role || "customer",
        businessName: updated.businessName || "",
        subscriptionPlan: updated.subscriptionPlan || "free",
      },
    });
  } catch (err) {
    res.status(500).json({ message: "Failed to update profile" });
  }
});

module.exports = router;
