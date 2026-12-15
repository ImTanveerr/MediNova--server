import express from 'express';
import { ALL_ROLES } from '../../utils/roles';
import { checkAuth } from '../../middleware/checkAuth';
import { StatsController } from './stats.controller';

const router = express.Router();

router.get(
    '/',
    checkAuth(...ALL_ROLES),
    StatsController.getDashboardStatsData
)


export const StatsRoutes = router;