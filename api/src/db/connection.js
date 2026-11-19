import knex from 'knex';
import knexfile from '../../knexfile.js';
import { config } from '../config.js';

export const db = knex(knexfile[config.env]);
