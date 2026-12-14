const jwt = require("jsonwebtoken");
const { ObjectId } = require("mongodb");
const { connectDB } = require("../db");

// find user by Better Auth string id or MongoDB ObjectId
async function findUserById(usersCollection, userId) {
  if (!userId) return null;
  let user = await usersCollection.findOne({ id: userId });
  if (!user && ObjectId.isValid(userId)) {
    user = await usersCollection.findOne({ _id: new ObjectId(userId) });
  }
  return user;
}

const verifyToken = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;

    if (!token) {
      return res.status(401).json({ message: "Unauthorized: token missing" });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET);
    } catch (err) {
      return res.status(401).json({ message: "Unauthorized: invalid or expired token" });
    }

    const db = await connectDB();
    const users = db.collection("users");
    const user = await findUserById(users, decoded.userId) || await users.findOne({ email: decoded.email });

    if (!user) {
      return res.status(401).json({ message: "Unauthorized: user not found" });
    }

    if (user.isBlocked) {
      return res.status(403).json({ message: "Your account has been blocked by admin" });
    }

    req.user = {
      userId: user._id.toString(),
      email: user.email,
      name: user.name,
      role: user.role || "customer",
      businessName: user.businessName || "",
      subscriptionPlan: user.subscriptionPlan || "free",
      subscriptionExpiresAt: user.subscriptionExpiresAt || null,
    };

    next();
  } catch (err) {
    res.status(500).json({ message: "Authentication check failed" });
  }
};

const requireRole = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ message: "Forbidden: you do not have permission" });
    }
    next();
  };
};

module.exports = { verifyToken, requireRole, findUserById };
