type PremiumUser = {
  isPremium: boolean;
  premiumPlan: string | null;
  premiumExpiresAt: Date | null;
};

export const getPremiumExpiresAt = (plan: string, from = new Date()) => {
  if (plan === 'lifetime') {
    return null;
  }

  const expiresAt = new Date(from);
  if (plan === 'monthly') {
    expiresAt.setMonth(expiresAt.getMonth() + 1);
    return expiresAt;
  }

  if (plan === 'yearly') {
    expiresAt.setFullYear(expiresAt.getFullYear() + 1);
    return expiresAt;
  }

  return null;
};

export const isPremiumActive = (user: PremiumUser | null | undefined, now = new Date()) => {
  if (!user?.isPremium || !user.premiumPlan) {
    return false;
  }

  if (user.premiumPlan === 'lifetime') {
    return true;
  }

  return !!user.premiumExpiresAt && user.premiumExpiresAt.getTime() > now.getTime();
};

export const toPremiumView = <T extends PremiumUser>(user: T, now = new Date()) => {
  const active = isPremiumActive(user, now);
  return {
    ...user,
    isPremium: active,
    premiumPlan: active ? user.premiumPlan : null,
  };
};

