import { toast } from "sonner";
import { friendlyMessage } from "@/lib/api/error-messages";

/** App-wide toasts. Plain wording only; errors go through friendlyMessage. */
export const notify = {
  success: (message: string) => toast.success(message),
  info: (message: string) => toast.message(message),
  error: (error: unknown) => toast.error(friendlyMessage(error)),
};
