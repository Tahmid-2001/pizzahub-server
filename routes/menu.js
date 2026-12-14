const express = require("express");
const { ObjectId } = require("mongodb");
const { connectDB } = require("../db");
const { verifyToken, requireRole } = require("../middleware/auth");

const router = express.Router();

// Helper to attach vendor info to menu items
async function attachVendorInfo(db, items) {
  if (!items.length) return [];
  const vendorIds = [...new Set(items.map((i) => i.vendorId).filter(Boolean))];
  const objectIds = vendorIds.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));

  const vendors = await db
    .collection("users")
    .find({ _id: { $in: objectIds } })
    .project({ name: 1, email: 1, image: 1, businessName: 1, subscriptionPlan: 1 })
    .toArray();

  const vendorMap = {};
  vendors.forEach((v) => {
    vendorMap[v._id.toString()] = {
      _id: v._id.toString(),
      name: v.name,
      businessName: v.businessName || v.name,
      image: v.image || "",
      subscriptionPlan: v.subscriptionPlan || "free",
    };
  });

  return items.map((item) => ({
    ...item,
    vendor: vendorMap[item.vendorId] || {
      name: "PizzaHub Partner",
      businessName: "PizzaHub Partner",
      subscriptionPlan: "free",
    },
  }));
}

// Public: Featured menu items for Home page (at least 6, premium vendors first)
router.get("/featured", async (req, res) => {
  try {
    const db = await connectDB();
    const items = await db
      .collection("menuItems")
      .find({ status: "approved" })
      .sort({ createdAt: -1 })
      .toArray();

    const enriched = await attachVendorInfo(db, items);

    // Put premium vendors first
    enriched.sort((a, b) => {
      const aPrem = a.vendor?.subscriptionPlan === "premium" ? 1 : 0;
      const bPrem = b.vendor?.subscriptionPlan === "premium" ? 1 : 0;
      return bPrem - aPrem;
    });

    res.json(enriched.slice(0, 6));
  } catch (err) {
    res.status(500).json({ message: "Failed to load featured menu items" });
  }
});

// Public: Browse approved menu items with search, category, location, and price sort
router.get("/", async (req, res) => {
  try {
    const { search, category, location, sort } = req.query;
    const query = { status: "approved" };

    if (category && category !== "All") {
      query.category = category;
    }
    if (location && location.trim()) {
      query.location = { $regex: location.trim(), $options: "i" };
    }
    if (search && search.trim()) {
      query.$or = [
        { itemName: { $regex: search.trim(), $options: "i" } },
        { description: { $regex: search.trim(), $options: "i" } },
        { location: { $regex: search.trim(), $options: "i" } },
      ];
    }

    let sortOption = { createdAt: -1 };
    if (sort === "price_asc") sortOption = { price: 1 };
    if (sort === "price_desc") sortOption = { price: -1 };

    const db = await connectDB();
    const items = await db.collection("menuItems").find(query).sort(sortOption).toArray();
    const enriched = await attachVendorInfo(db, items);

    res.json(enriched);
  } catch (err) {
    res.status(500).json({ message: "Failed to load menu items" });
  }
});

// Vendor: Get logged-in vendor's own menu items
router.get("/vendor/my-items", verifyToken, requireRole("vendor"), async (req, res) => {
  try {
    const db = await connectDB();
    const items = await db
      .collection("menuItems")
      .find({ vendorId: req.user.userId })
      .sort({ createdAt: -1 })
      .toArray();

    res.json(items);
  } catch (err) {
    res.status(500).json({ message: "Failed to load your menu items" });
  }
});

// Private: Get single menu item details
router.get("/:id", verifyToken, async (req, res) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid menu item ID" });
    }

    const db = await connectDB();
    const item = await db.collection("menuItems").findOne({ _id: new ObjectId(id) });
    if (!item) {
      return res.status(404).json({ message: "Menu item not found" });
    }

    // Customers can only view approved items; vendor owner and admin can view any status
    const isOwner = item.vendorId === req.user.userId;
    const isAdmin = req.user.role === "admin";
    if (item.status !== "approved" && !isOwner && !isAdmin) {
      return res.status(404).json({ message: "This menu item is not available" });
    }

    const [enriched] = await attachVendorInfo(db, [item]);
    res.json(enriched);
  } catch (err) {
    res.status(500).json({ message: "Failed to load item details" });
  }
});

// Vendor: Create new menu item (Free plan max 3 active/pending items)
router.post("/", verifyToken, requireRole("vendor"), async (req, res) => {
  try {
    const { itemName, category, description, price, location, images } = req.body;

    if (!itemName || !category || !description || !price || !location) {
      return res.status(400).json({ message: "All required fields must be filled" });
    }

    const imageList = Array.isArray(images) ? images.filter(Boolean) : images ? [images] : [];
    if (imageList.length === 0) {
      return res.status(400).json({ message: "At least one item image is required" });
    }

    const db = await connectDB();

    // Enforce Free plan limit (max 3 active/pending items)
    if (req.user.subscriptionPlan !== "premium") {
      const activeCount = await db.collection("menuItems").countDocuments({
        vendorId: req.user.userId,
        status: { $in: ["pending", "approved"] },
      });

      if (activeCount >= 3) {
        return res.status(403).json({
          message: "Free plan allows up to 3 active items. Upgrade to Premium for unlimited items.",
        });
      }
    }

    const newItem = {
      vendorId: req.user.userId,
      itemName: itemName.trim(),
      category,
      description: description.trim(),
      price: Number(price),
      location: location.trim(),
      images: imageList,
      status: "pending",
      createdAt: new Date(),
    };

    const result = await db.collection("menuItems").insertOne(newItem);
    res.status(201).json({ message: "Menu item submitted for admin approval", _id: result.insertedId });
  } catch (err) {
    res.status(500).json({ message: "Failed to add menu item" });
  }
});

// Vendor: Update own menu item or toggle availability
router.put("/:id", verifyToken, requireRole("vendor"), async (req, res) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid item ID" });
    }

    const db = await connectDB();
    const existing = await db.collection("menuItems").findOne({ _id: new ObjectId(id) });

    if (!existing) {
      return res.status(404).json({ message: "Menu item not found" });
    }
    if (existing.vendorId !== req.user.userId) {
      return res.status(403).json({ message: "You can only update your own items" });
    }

    const { itemName, category, description, price, location, images, status } = req.body;
    const updateDoc = {};

    if (itemName) updateDoc.itemName = itemName.trim();
    if (category) updateDoc.category = category;
    if (description) updateDoc.description = description.trim();
    if (price !== undefined) updateDoc.price = Number(price);
    if (location) updateDoc.location = location.trim();
    if (Array.isArray(images) && images.length > 0) updateDoc.images = images;

    // Vendor can only toggle between approved and inactive (never self-approve pending/rejected)
    if (status === "inactive" && existing.status === "approved") {
      updateDoc.status = "inactive";
    } else if (status === "approved" && existing.status === "inactive") {
      if (req.user.subscriptionPlan !== "premium") {
        const activeCount = await db.collection("menuItems").countDocuments({
          vendorId: req.user.userId,
          status: { $in: ["pending", "approved"] },
        });
        if (activeCount >= 3) {
          return res.status(403).json({
            message: "Free plan allows max 3 active items. Upgrade to Premium to activate more.",
          });
        }
      }
      updateDoc.status = "approved";
    }

    await db.collection("menuItems").updateOne({ _id: new ObjectId(id) }, { $set: updateDoc });
    res.json({ message: "Menu item updated successfully" });
  } catch (err) {
    res.status(500).json({ message: "Failed to update menu item" });
  }
});

// Vendor: Delete own menu item
router.delete("/:id", verifyToken, requireRole("vendor"), async (req, res) => {
  try {
    const { id } = req.params;
    if (!ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid item ID" });
    }

    const db = await connectDB();
    const existing = await db.collection("menuItems").findOne({ _id: new ObjectId(id) });

    if (!existing) {
      return res.status(404).json({ message: "Menu item not found" });
    }
    if (existing.vendorId !== req.user.userId) {
      return res.status(403).json({ message: "You can only delete your own items" });
    }

    await db.collection("menuItems").deleteOne({ _id: new ObjectId(id) });
    res.json({ message: "Menu item deleted" });
  } catch (err) {
    res.status(500).json({ message: "Failed to delete menu item" });
  }
});

module.exports = router;
