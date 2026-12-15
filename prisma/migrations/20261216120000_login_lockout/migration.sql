-- Sign-in lockout after repeated failed passwords
ALTER TABLE "user" ADD COLUMN "failedLoginCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "lockedUntil" TIMESTAMP(3);
