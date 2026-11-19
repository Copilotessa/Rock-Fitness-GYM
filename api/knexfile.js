import 'dotenv/config';

const base = {
  client: 'mysql2',
  migrations: { directory: './src/db/migrations' },
};

const connection = (database) => ({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database,
});

export default {
  development: { ...base, connection: connection(process.env.DB_NAME || 'rock_fitness') },
  test: { ...base, connection: connection(process.env.DB_NAME_TEST || 'rock_fitness_test') },
  production: { ...base, connection: connection(process.env.DB_NAME) },
};
