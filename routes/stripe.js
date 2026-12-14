const express = require("express");
const Stripe = require("stripe");
const { ObjectId } = require("mongodb");
const { connectDB } = require("../db");
const { verifyToken, requireRole } = require("../middleware/auth");

const router = express.Router();

function getStripe() {
  if (!process.env.STRIPE_SECRET_KEY) {
    throw new Error("STRIPE_SECRET_KEY is not configured");
  }
  return new Stripe(process.env.STRIPE_SECRET_KEY);
}

// Vendor: Create Stripe Checkout Session for Premium Subscription
router.post("/create-checkout-session", verifyToken, requireRole("vendor"), async (req, res) => {
  try {
    if (req.user.subscriptionPlan === "premium") {
      return res.status(400).json({ message: "You are already on the Premium plan" });
    }

    const stripe = getStripe();
    const clientUrl = process.env.CLIENT_URL || "http://localhost:3000";

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      payment_method_types: ["card"],
      customer_email: req.user.email,
      line_items: [
        {
          price_data: {
            currency: "usd",
            product_data: {
              name: "PizzaHub Vendor Premium Plan",
              description: "Unlimited menu items, Premium badge, and featured homepage placement",
            },
            unit_amount: 1900, // $19.00/month
            recurring: { interval: "month" },
          },
          quantity: 1,
        },
      ],
      metadata: {
        vendorId: req.user.userId,
        plan: "premium",
      },
      subscription_data: {
        metadata: {
          vendorId: req.user.userId,
          plan: "premium",
        },
      },
      success_url: `${clientUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${clientUrl}/payment/cancel`,
    });

    res.json({ url: session.url, sessionId: session.id });
  } catch (err) {
    console.error("Stripe checkout error:", err.message);
    res.status(500).json({ message: "Failed to create Stripe checkout session" });
  }
});

// Stripe Webhook Handler (mounted with express.raw in index.js)
async function handleStripeWebhook(req, res) {
  const sig = req.headers["stripe-signature"];
  let event;

  try {
    const stripe = getStripe();
    event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    console.error("Webhook signature verification failed:", err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  try {
    const db = await connectDB();

    if (event.type === "checkout.session.completed") {
      const session = event.data.object;
      const vendorId = session.metadata?.vendorId;

      if (vendorId && ObjectId.isValid(vendorId)) {
        const existingTx = await db
          .collection("transactions")
          .findOne({ stripeSessionId: session.id });

        if (!existingTx) {
          await db.collection("transactions").insertOne({
            vendorId,
            plan: "premium",
            amount: (session.amount_total || 1900) / 100,
            currency: (session.currency || "usd").toUpperCase(),
            stripeSessionId: session.id,
            stripeSubscriptionId: session.subscription || "",
            status: session.payment_status === "paid" ? "paid" : "pending",
            createdAt: new Date(),
          });
        }

        if (session.payment_status === "paid") {
          const expiresAt = new Date();
          expiresAt.setDate(expiresAt.getDate() + 30);

          await db.collection("users").updateOne(
            { _id: new ObjectId(vendorId) },
            {
              $set: {
                subscriptionPlan: "premium",
                subscriptionExpiresAt: expiresAt,
              },
            }
          );
        }
      }
    }

    // Handle subscription cancellation or expiration
    if (event.type === "customer.subscription.deleted") {
      const subscription = event.data.object;
      const vendorId = subscription.metadata?.vendorId;

      if (vendorId && ObjectId.isValid(vendorId)) {
        await db.collection("users").updateOne(
          { _id: new ObjectId(vendorId) },
          {
            $set: {
              subscriptionPlan: "free",
              subscriptionExpiresAt: null,
            },
          }
        );
      }
    }

    res.json({ received: true });
  } catch (err) {
    console.error("Webhook processing error:", err.message);
    res.status(500).json({ message: "Webhook handler error" });
  }
}

module.exports = { stripeRouter: router, handleStripeWebhook };
