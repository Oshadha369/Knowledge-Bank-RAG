import { z } from "zod";

export const MIN_PASSWORD_LENGTH = 8;

const email = z
  .string()
  .trim()
  .min(1, "Enter your email.")
  .email("Enter an email like name@example.com.");
const newPassword = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters.`)
  .max(128, "Please keep the password under 128 characters.");
const code = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "Enter the 6 numbers from your email.");

export const signInSchema = z.object({
  email,
  password: z.string().min(1, "Enter your password."),
});
export const signUpSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, "Tell us what to call you.")
    .max(80, "Please keep it under 80 letters."),
  email,
  password: newPassword,
});
export const verifySchema = z.object({ email, code });
export const forgotSchema = z.object({ email });
export const resetSchema = z.object({ email, code, password: newPassword });
