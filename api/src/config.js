import 'dotenv/config';

const env = process.env.NODE_ENV || 'development';
const DEV_ENVS = ['development', 'test'];

function jwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (secret) {
    if (!DEV_ENVS.includes(process.env.NODE_ENV) && secret.length < 32) {
      throw new Error('JWT_SECRET must be at least 32 characters outside development/test');
    }
    return secret;
  }
  // Fail closed: the fallback is allowed only when NODE_ENV is explicitly development or test.
  if (!DEV_ENVS.includes(process.env.NODE_ENV)) {
    throw new Error('JWT_SECRET is required (set NODE_ENV=development for local use)');
  }
  return 'dev-secret-change-me';
}

export const config = {
  env,
  port: Number(process.env.PORT || 4000),
  jwtSecret: jwtSecret(),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '12h',
};
