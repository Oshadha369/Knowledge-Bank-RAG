"""What the app knows, for certain, about how much of the AI models' allowance it has used.

Google gives no "remaining quota" figure for an API key. What is real, and what this package
keeps: how many requests the app made that Google accepted today, the limit sizes Google reported
when it refused us, and when it said we could try again. Nothing here is estimated."""
