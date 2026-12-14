const express = require("express");
const { ObjectId } = require("mongodb");
const { connectDB } = require("../db");
const { verifyToken, requireRole } = require("../middleware/auth");

const router = express.Router();

// Protect all admin routes
router.use(verifyToken, requireRole("admin"));

// Admin Dashboard Overview stats
router.get("/stats", async (req, res) => {
  try {
    const db = await connectDB();
    const [users, items, transactions, orders] = await Promise.all([
      db.collection("users").find().toArray(),
      db.collection("menuItems").find().toArray(),
      db.collection("transactions").find().toArray(),
      db.collection("orders").find().toArray(),
    ]);

    res.json({
      totalUsers: users.length,
      totalVendors: users.filter((u) => u.role === "vendor").length,
      totalCustomers: users.filter((u) => (u.role || "customer") === "customer").length,
      totalMenuItems: items.length,
      pendingMenuItems: items.filter((i) => i.status === "pending").length,
      approvedMenuItems: items.filter((i) => i.status === "approved").length,
      rejectedMenuItems: items.filter((i) => i.status === "rejected").length,
      totalTransactions: transactions.length,
      totalOrders: orders.length,
    });
  } catch (err) {
    res.status(500).json({ message: "Failed to load admin stats" });
  }
});

// Admin: View, search, and filter all users
router.get("/users", async (req, res) => {
  try {
    const { search, role } = req.query;
    const query = {};

    if (role && role !== "all") {
      query.role = role;
    }
    if (search && search.trim()) {
      query.$or = [
        { name: { $regex: search.trim(), $options: "i" } },
        { email: { $regex: search.trim(), $options: "i" } },
      ];
    }

    const db = await connectDB();
    const users = await db
      .collection("users")
      .find(query)
      .project({ password: 0 })
      .sort({ createdAt: -1 })
      .toArray();

    res.json(users);
  } catch (err) {
    res.status(500).json({ message: "Failed to load users" });
  }
});

// Admin: View, search, and filter all menu items
router.get("/menu", async (req, res) => {
  try {
    const { search, status, category } = req.query;
    const query = {};

    if (status && status !== "all") query.status = status;
    if (category && category !== "All") query.category = category;
    if (search && search.trim()) {
      query.itemName = { $regex: search.trim(), $options: "i" };
    }

    const db = await connectDB();
    const items = await db.collection("menuItems").find(query).sort({ createdAt: -1 }).toArray();

    const vendorIds = [...new Set(items.map((i) => i.vendorId).filter((id) => ObjectId.isValid(id)))].map(
      (id) => new ObjectId(id)
    );
    const vendors = await db
      .collection("users")
      .find({ _id: { $in: vendorIds } })
      .project({ name: 1, email: 1, businessName: 1 })
      .toArray();

    const vendorMap = {};
    vendors.forEach((v) => (vendorMap[v._id.toString()] = v));

    const enriched = items.map((item) => ({
      ...item,
      vendor: vendorMap[item.vendorId] || null,
    }));

    res.json(enriched);
  } catch (err) {
    res.status(500).json({ message: "Failed to load menu items" });
  }
});

// Admin: Approve, reject, or deactivate menu item
router.patch("/menu/:id/status", async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid item ID" });
    }
    if (!["pending", "approved", "rejected", "inactive"].includes(status)) {
      return res.status(400).json({ message: "Invalid status value" });
    }

    const db = await connectDB();
    const result = await db
      .collection("menuItems")
      .updateOne({ _id: new ObjectId(id) }, { $set: { status } });

    if (result.matchedCount === 0) {
      return res.status(404).json({ message: "Menu item not found" });
    }

    res.json({ message: `Menu item marked as ${status}` });
  } catch (err) {
    res.status(500).json({ message: "Failed to update menu item status" });
  }
});

// Admin: Delete inappropriate menu item
router.delete("/menu/:id", async (req, res) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid item ID" });
    }

    const db = await connectDB();
    const result = await db.collection("menuItems").deleteOne({ _id: new ObjectId(id) });

    if (result.deletedCount === 0) {
      return res.status(404).json({ message: "Menu item not found" });
    }

    res.json({ message: "Menu item deleted" });
  } catch (err) {
    res.status(500).json({ message: "Failed to delete menu item" });
  }
});

// Admin: Read-only platform transactions (editing/deleting intentionally not allowed)
router.get("/transactions", async (req, res) => {
  try {
    const db = await connectDB();
    const transactions = await db
      .collection("transactions")
      .find()
      .sort({ createdAt: -1 })
      .toArray();

    const vendorIds = [
      ...new Set(transactions.map((t) => t.vendorId).filter((id) => ObjectId.isValid(id))),
    ].map((id) => new ObjectId(id));

    const vendors = await db
      .collection("users")
      .find({ _id: { $in: vendorIds } })
      .project({ name: 1, email: 1, businessName: 1 })
      .toArray();

    const vendorMap = {};
    vendors.forEach((v) => (vendorMap[v._id.toString()] = v));

    const enriched = transactions.map((t) => ({
      ...t,
      vendor: vendorMap[t.vendorId] || null,
    }));

    res.json(enriched);
  } catch (err) {
    res.status(500).json({ message: "Failed to load transactions" });
  }
});

module.exports = router;
