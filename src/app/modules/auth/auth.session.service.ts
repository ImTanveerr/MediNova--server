import status from "http-status";
import { JwtPayload } from "jsonwebtoken";
import { envVars } from "../../config/env";
import AppError from "../../errors/AppError";
import { IRequestUser } from "../../interfaces/requestUser.interface";
import { prisma } from "../../lib/prisma";
import { jwtUtils } from "../../utils/jwt";
import { tokenUtils } from "../../utils/token";

/** The signed-in user and token refresh. */
export const getMe = async (user : IRequestUser) => {
    const isUserExists = await prisma.user.findUnique({
        where : {
            id : user.userId,
        },
        include : {
            patient : {
                include : {
                    // doctor name/designation so the profile can show the next visit
                    appointments : {
                        include : { doctor : { select : { id : true, name : true, designation : true } } },
                        orderBy : { expectedTime : "asc" },
                    },
                    reviews : true,
                    prescriptions : true,
                    medicalReports : true,
                    patientHealthData : true,
                }
            },
            doctor : {
                include : {
                    // specialty titles (not just ids) and weekly chamber hours for the profile page
                    specialties : { include : { specialty : { select : { id : true, title : true, icon : true } } } },
                    availabilities : { select : { id : true, dayOfWeek : true, startTime : true, endTime : true } },
                    appointments : {
                        include : { patient : { select : { id : true, name : true } } },
                        orderBy : { expectedTime : "asc" },
                    },
                    reviews : true,
                    prescriptions : true,
                }
            },
            admin : true,
        }
    })

    if (!isUserExists) {
        throw new AppError(status.NOT_FOUND, "User not found");
    }

    return isUserExists;
}

/**
 * Lightweight "who am I" for route guards and the dashboard chrome: just the account fields plus
 * the profile's name/photo. getMe (below) loads every relation and is only needed on profile pages.
 */
export const getSessionUser = async (user : IRequestUser) => {
    const sessionUser = await prisma.user.findUnique({
        where : { id : user.userId },
        select : {
            id : true,
            name : true,
            email : true,
            role : true,
            status : true,
            image : true,
            emailVerified : true,
            needPasswordChange : true,
            patient : { select : { id : true, name : true, profilePhoto : true } },
            doctor : { select : { id : true, name : true, profilePhoto : true } },
            admin : { select : { id : true, name : true, profilePhoto : true } },
        },
    })

    if (!sessionUser) {
        throw new AppError(status.NOT_FOUND, "User not found");
    }

    return sessionUser;
}

export const getNewToken = async (refreshToken : string, sessionToken : string) => {

    const isSessionTokenExists = await prisma.session.findUnique({
        where : {
            token : sessionToken,
        },
        include : {
            user : true,
        }
    })

    if(!isSessionTokenExists){
        throw new AppError(status.UNAUTHORIZED, "Invalid session token");
    }

    const verifiedRefreshToken = jwtUtils.verifyToken(refreshToken, envVars.REFRESH_TOKEN_SECRET, "HS256")


    if(!verifiedRefreshToken.success && verifiedRefreshToken.error){
        throw new AppError(status.UNAUTHORIZED, "Invalid refresh token");
    }

    const data = verifiedRefreshToken.data as JwtPayload;

    const newAccessToken = tokenUtils.getAccessToken({
        userId: data.userId,
        role: data.role,
        name: data.name,
        email: data.email,
        status: data.status,
        isDeleted: data.isDeleted,
        emailVerified: data.emailVerified,
    });

    const newRefreshToken = tokenUtils.getRefreshToken({
        userId: data.userId,
        role: data.role,
        name: data.name,
        email: data.email,
        status: data.status,
        isDeleted: data.isDeleted,
        emailVerified: data.emailVerified,
    });

    const {token} = await prisma.session.update({
        where : {
            token : sessionToken
        },
        data : {
            token : sessionToken,
            expiresAt: new Date(Date.now() + 60 * 60 * 60 * 24 * 1000),
            updatedAt: new Date(),
        }
    })

    return {
        accessToken : newAccessToken,
        refreshToken : newRefreshToken,
        sessionToken : token,
    }

}
