import "dotenv/config";

function str(name: string, fallback = ""): string {
  const v = process.env[name];
  return v !== undefined && v !== "" ? v : fallback;
}

export const env = {
  port: Number(str("PORT", "5000")),
  nodeEnv: str("NODE_ENV", "development"),
  mongoUri: str("MONGODB_URI", "mongodb://127.0.0.1:27017"),
  mongoDbName: str("MONGODB_DB_NAME", "pizzahub"),
  clientUrl: str("CLIENT_URL", "http://localhost:3000"),
  jwksUrl: str("AUTH_JWKS_URL", "http://localhost:3000/api/auth/jwks"),
  issuer: str("AUTH_ISSUER", "http://localhost:3000"),
  audience: str("AUTH_AUDIENCE", "pizzahub-api"),
  jwtAlgorithm: str("AUTH_JWT_ALGORITHM", "EdDSA"),
  stripeSecretKey: str("STRIPE_SECRET_KEY"),
  stripeWebhookSecret: str("STRIPE_WEBHOOK_SECRET"),
  stripePriceId: str("STRIPE_PRICE_ID"),
  imgbbApiKey: str("IMGBB_API_KEY"),
};

export const stripeConfigured = Boolean(env.stripeSecretKey && env.stripePriceId);
