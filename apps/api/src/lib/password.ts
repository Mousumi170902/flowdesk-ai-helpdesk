import bcrypt from 'bcryptjs';
import { config } from '../config.js';

export const hashPassword = (password: string) => bcrypt.hash(password, config.BCRYPT_ROUNDS);
export const verifyPassword = (password: string, hash: string) => bcrypt.compare(password, hash);

// Compared against when the email is unknown, so a failed login takes the same
// time whether or not the account exists (no user enumeration by timing).
const dummyHash = bcrypt.hashSync('not-a-real-password', config.BCRYPT_ROUNDS);
export const burnPasswordCheck = (password: string) => bcrypt.compare(password, dummyHash);
