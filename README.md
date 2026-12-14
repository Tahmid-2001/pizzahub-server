# PizzaHub Server

Express.js and MongoDB backend for PizzaHub - Pizza Ordering & Delivery Platform.

## Features

- JWT authentication and role-based access control (`admin`, `vendor`, `customer`)
- Public menu browsing with search, category/location filtering, and price sorting (`price_asc`, `price_desc`)
- Vendor menu CRUD with Free plan (max 3 active items) and Premium plan (unlimited items)
- Order placement, duplicate active order prevention, customer cancellation, and vendor accept/reject
- Stripe Checkout session creation and webhook verification for Vendor Premium subscriptions
- Admin endpoints for user management, menu item approval/rejection, and read-only transaction logs

## Local Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Create a `.env` file using `.env.example` as a template:
   - `PORT`
   - `MONGO_URI`
   - `DB_NAME`
   - `JWT_SECRET`
   - `CLIENT_URL`
   - `STRIPE_SECRET_KEY`
   - `STRIPE_WEBHOOK_SECRET`
   - `NODE_ENV`
3. Start the server:
   ```bash
   npm run dev
   ```
