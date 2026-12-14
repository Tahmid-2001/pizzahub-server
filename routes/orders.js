const express = require("express");
const { ObjectId } = require("mongodb");
const { connectDB } = require("../db");
const { verifyToken, requireRole } = require("../middleware/auth");

const router = express.Router();

// Helper to enrich orders with item, vendor, and customer info
async function enrichOrders(db, orders) {
  if (!orders.length) return [];

  const itemIds = [...new Set(orders.map((o) => o.itemId).filter((id) => ObjectId.isValid(id)))].map(
    (id) => new ObjectId(id)
  );
  const userIds = [
    ...new Set(
      orders
        .flatMap((o) => [o.vendorId, o.customerId])
        .filter((id) => ObjectId.isValid(id))
    ),
  ].map((id) => new ObjectId(id));

  const [items, users] = await Promise.all([
    db.collection("menuItems").find({ _id: { $in: itemIds } }).toArray(),
    db
      .collection("users")
      .find({ _id: { $in: userIds } })
      .project({ name: 1, email: 1, businessName: 1, image: 1 })
      .toArray(),
  ]);

  const itemMap = {};
  items.forEach((i) => (itemMap[i._id.toString()] = i));

  const userMap = {};
  users.forEach((u) => (userMap[u._id.toString()] = u));

  return orders.map((order) => ({
    ...order,
    item: itemMap[order.itemId] || null,
    vendor: userMap[order.vendorId] || null,
    customer: userMap[order.customerId] || null,
  }));
}

// Customer: Place a new order
router.post("/", verifyToken, requireRole("customer"), async (req, res) => {
  try {
    const { itemId, deliveryDate, deliveryAddress, message } = req.body;

    if (!itemId || !deliveryDate || !deliveryAddress) {
      return res.status(400).json({ message: "Item, delivery date, and address are required" });
    }
    if (!ObjectId.isValid(itemId)) {
      return res.status(400).json({ message: "Invalid menu item ID" });
    }

    const db = await connectDB();
    const item = await db.collection("menuItems").findOne({ _id: new ObjectId(itemId) });

    if (!item || item.status !== "approved") {
      return res.status(404).json({ message: "This menu item is not available for ordering" });
    }

    if (item.vendorId === req.user.userId) {
      return res.status(403).json({ message: "You cannot order your own menu item" });
    }

    // Prevent duplicate active orders for the same item and delivery date
    const duplicate = await db.collection("orders").findOne({
      customerId: req.user.userId,
      itemId: item._id.toString(),
      deliveryDate,
      status: { $in: ["pending", "accepted"] },
    });

    if (duplicate) {
      return res.status(409).json({
        message: "You already have an active order for this item on this delivery date",
      });
    }

    const newOrder = {
      itemId: item._id.toString(),
      vendorId: item.vendorId,
      customerId: req.user.userId,
      deliveryDate,
      deliveryAddress: deliveryAddress.trim(),
      message: (message || "").trim(),
      status: "pending",
      createdAt: new Date(),
    };

    const result = await db.collection("orders").insertOne(newOrder);
    res.status(201).json({ message: "Order placed successfully", _id: result.insertedId });
  } catch (err) {
    res.status(500).json({ message: "Failed to place order" });
  }
});

// Customer: Get my orders
router.get("/my", verifyToken, requireRole("customer"), async (req, res) => {
  try {
    const db = await connectDB();
    const orders = await db
      .collection("orders")
      .find({ customerId: req.user.userId })
      .sort({ createdAt: -1 })
      .toArray();

    const enriched = await enrichOrders(db, orders);
    res.json(enriched);
  } catch (err) {
    res.status(500).json({ message: "Failed to load your orders" });
  }
});

// Customer: Cancel own pending order
router.patch("/:id/cancel", verifyToken, requireRole("customer"), async (req, res) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid order ID" });
    }

    const db = await connectDB();
    const order = await db.collection("orders").findOne({ _id: new ObjectId(id) });

    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }
    if (order.customerId !== req.user.userId) {
      return res.status(403).json({ message: "You can only cancel your own orders" });
    }
    if (order.status !== "pending") {
      return res.status(400).json({ message: "Only pending orders can be cancelled" });
    }

    await db
      .collection("orders")
      .updateOne({ _id: new ObjectId(id) }, { $set: { status: "cancelled" } });

    res.json({ message: "Order cancelled successfully" });
  } catch (err) {
    res.status(500).json({ message: "Failed to cancel order" });
  }
});

// Customer: Dashboard stats
router.get("/customer/stats", verifyToken, requireRole("customer"), async (req, res) => {
  try {
    const db = await connectDB();
    const orders = await db.collection("orders").find({ customerId: req.user.userId }).toArray();

    res.json({
      total: orders.length,
      pending: orders.filter((o) => o.status === "pending").length,
      accepted: orders.filter((o) => o.status === "accepted").length,
      rejected: orders.filter((o) => o.status === "rejected").length,
      cancelled: orders.filter((o) => o.status === "cancelled").length,
    });
  } catch (err) {
    res.status(500).json({ message: "Failed to load customer stats" });
  }
});

// Vendor: Get incoming customer orders
router.get("/vendor", verifyToken, requireRole("vendor"), async (req, res) => {
  try {
    const db = await connectDB();
    const orders = await db
      .collection("orders")
      .find({ vendorId: req.user.userId })
      .sort({ createdAt: -1 })
      .toArray();

    const enriched = await enrichOrders(db, orders);
    res.json(enriched);
  } catch (err) {
    res.status(500).json({ message: "Failed to load customer orders" });
  }
});

// Vendor: Accept or reject a pending order (only once)
router.patch("/:id/status", verifyToken, requireRole("vendor"), async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid order ID" });
    }
    if (!["accepted", "rejected"].includes(status)) {
      return res.status(400).json({ message: "Status must be accepted or rejected" });
    }

    const db = await connectDB();
    const order = await db.collection("orders").findOne({ _id: new ObjectId(id) });

    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }
    if (order.vendorId !== req.user.userId) {
      return res.status(403).json({ message: "You can only manage orders for your own restaurant" });
    }
    if (order.status !== "pending") {
      return res.status(400).json({ message: "Only pending orders can be accepted or rejected" });
    }

    await db.collection("orders").updateOne({ _id: new ObjectId(id) }, { $set: { status } });
    res.json({ message: `Order ${status} successfully` });
  } catch (err) {
    res.status(500).json({ message: "Failed to update order status" });
  }
});

// Vendor: Dashboard stats
router.get("/vendor/stats", verifyToken, requireRole("vendor"), async (req, res) => {
  try {
    const db = await connectDB();
    const [items, orders] = await Promise.all([
      db.collection("menuItems").find({ vendorId: req.user.userId }).toArray(),
      db.collection("orders").find({ vendorId: req.user.userId }).toArray(),
    ]);

    res.json({
      totalMenuItems: items.length,
      activeMenuItems: items.filter((i) => i.status === "approved").length,
      pendingMenuItems: items.filter((i) => i.status === "pending").length,
      pendingOrders: orders.filter((o) => o.status === "pending").length,
      acceptedOrders: orders.filter((o) => o.status === "accepted").length,
      rejectedOrders: orders.filter((o) => o.status === "rejected").length,
      subscriptionPlan: req.user.subscriptionPlan || "free",
    });
  } catch (err) {
    res.status(500).json({ message: "Failed to load vendor stats" });
  }
});

module.exports = router;
