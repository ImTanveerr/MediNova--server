/* eslint-disable @typescript-eslint/no-explicit-any */
import jwt, { Algorithm, JwtPayload, SignOptions } from "jsonwebtoken";

/**
 * Access tokens: ES256, signed with the backend's private key and checked with the public key
 * (the website holds only the public key, so it can check tokens but never create them).
 * Refresh tokens: HS256 with a secret that never leaves the backend.
 * Verification always pins the expected algorithm, so a token can't pick a weaker one.
 */
const createToken = (payload: JwtPayload, key: string, { expiresIn }: SignOptions, algorithm: Algorithm) => {
    return jwt.sign(payload, key, { expiresIn, algorithm });
}

const verifyToken = (token: string, key: string, algorithm: Algorithm) => {
    try {
        const decoded = jwt.verify(token, key, { algorithms: [algorithm] }) as JwtPayload;
        return {
            success: true,
            data: decoded
        }
    } catch (error: any) {
        return {
            success: false,
            message: error.message,
            error
        }
    }
}

const decodeToken = (token: string) => {
    const decoded = jwt.decode(token) as JwtPayload;
    return decoded;
}


export const jwtUtils = {
    createToken,
    verifyToken,
    decodeToken,
}
