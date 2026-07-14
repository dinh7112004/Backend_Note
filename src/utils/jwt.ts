const jwtSecret = process.env.JWT_SECRET;

if (!jwtSecret) {
  throw new Error('Missing JWT_SECRET environment variable');
}

const JWT_SECRET: string = jwtSecret;

export default JWT_SECRET;
