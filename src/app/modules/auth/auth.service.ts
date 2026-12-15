import { registerPatient, loginUser } from "./auth.account.service";
import { getMe, getSessionUser, getNewToken } from "./auth.session.service";
import { changePassword, logoutUser, verifyEmail, forgetPassword, resetPassword } from "./auth.password.service";
import { googleLoginSuccess } from "./auth.google.service";

export const AuthService = {
    getSessionUser,
    registerPatient,
    loginUser,
    getMe,
    getNewToken,
    changePassword,
    logoutUser,
    verifyEmail,
    forgetPassword,
    resetPassword,
    googleLoginSuccess,
};
