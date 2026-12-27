type Environment = { NODE_ENV?: string; CREATOR_STUDIO_ENABLED?: string };

/**
 * Deployed builds keep Creator Studio off until CREATOR_STUDIO_ENABLED is exactly "true".
 * The switch never grants access. Each member still needs the creator entitlement.
 */
export function creatorStudioEnabled(environment: Environment = process.env as Environment) {
  return environment.NODE_ENV !== "production" || environment.CREATOR_STUDIO_ENABLED === "true";
}
