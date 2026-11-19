import 'dotenv/config';

const env = process.env.NODE_ENV || 'development';

function jwtSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  if (env === 'production') throw new Error('JWT_SECRET is required in production');
  return 'dev-secret-change-me';
}

export const config = {
  env,
  port: Number(process.env.PORT || 4000),
  jwtSecret: jwtSecret(),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '12h',
};
