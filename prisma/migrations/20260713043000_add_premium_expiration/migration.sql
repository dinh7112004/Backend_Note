-- Add expiration timestamp for monthly/yearly premium plans.
ALTER TABLE "User" ADD COLUMN "premiumExpiresAt" TIMESTAMP(3);

