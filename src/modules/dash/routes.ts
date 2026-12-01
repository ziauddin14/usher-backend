import { Router } from 'express';
import { currentUser, DASHBOARD_ROLES, requireAuth, requireRole } from '../../lib/auth.js';
import { parse } from '../../lib/errors.js';
import { dashExport } from './export.js';
import {
  exportQuery,
  monthQuery,
  periodQuery,
  unitParams,
  userParams,
  villageBrowseQuery,
} from './schemas.js';
import { browseVillages, unitsTree } from './villages.js';
import { villagesExport } from './villages-export.js';
import { unitErp, userErp } from '../erp/service.js';
import {
  childrenTable,
  overview,
  unitDonorCategories,
  unitPledges,
  unitTasks,
  unitVillages,
  zimmedarDays,
  zimmedaranTable,
} from './service.js';

/**
 * Read-only dashboards for supervisors and Tehsil Zimmedaran (each in their own scope, by unit
 * path). Ushar Zimmedaran get 403 on every /dash route.
 */
export function dashRouter(): Router {
  const router = Router();
  router.use(requireAuth, requireRole(...DASHBOARD_ROLES));

  router.get('/units/:code/overview', async (req, res) => {
    const { code } = parse(unitParams, req.params);
    const { period, date, from } = parse(periodQuery, req.query);
    res.json(await overview(currentUser(req), code, period, date, from));
  });

  router.get('/units/:code/zimmedaran', async (req, res) => {
    const { code } = parse(unitParams, req.params);
    const { period, date, from } = parse(periodQuery, req.query);
    res.json(await zimmedaranTable(currentUser(req), code, period, date, from));
  });

  router.get('/units/:code/children', async (req, res) => {
    const { code } = parse(unitParams, req.params);
    const { period, date, from } = parse(periodQuery, req.query);
    res.json(await childrenTable(currentUser(req), code, period, date, from));
  });

  /** ERP (E-Raseed) receipts of the unit in the period (CTO 11 Nov 2026). */
  router.get('/units/:code/erp', async (req, res) => {
    const { code } = parse(unitParams, req.params);
    res.json(await unitErp(currentUser(req), code, parse(periodQuery, req.query)));
  });

  /** Meeting-task and other-work counts of the unit in the period (CTO 13 Nov 2026). */
  router.get('/units/:code/tasks', async (req, res) => {
    const { code } = parse(unitParams, req.params);
    const { period, date, from } = parse(periodQuery, req.query);
    res.json(await unitTasks(currentUser(req), code, period, date, from));
  });

  /** One zimmedar's ERP receipts: written vs ERP, by mad, by donor, lines (CTO 13 Nov 2026). */
  router.get('/zimmedaran/:userId/erp', async (req, res) => {
    const { userId } = parse(userParams, req.params);
    res.json(await userErp(currentUser(req), userId, parse(periodQuery, req.query)));
  });

  /** The unit's niyyat: open now, written and received in the period (CTO 13 Nov 2026). */
  router.get('/units/:code/pledges', async (req, res) => {
    const { code } = parse(unitParams, req.params);
    const { period, date, from } = parse(periodQuery, req.query);
    res.json(await unitPledges(currentUser(req), code, period, date, from));
  });

  /** Donors and wusooli by category (Usher management, 1 Dec 2026). */
  router.get('/units/:code/donor-categories', async (req, res) => {
    const { code } = parse(unitParams, req.params);
    const { period, date, from } = parse(periodQuery, req.query);
    res.json(await unitDonorCategories(currentUser(req), code, period, date, from));
  });

  router.get('/units/:code/villages', async (req, res) => {
    const { code } = parse(unitParams, req.params);
    const { month } = parse(monthQuery, req.query);
    res.json(await unitVillages(currentUser(req), code, month));
  });

  router.get('/zimmedaran/:userId/days', async (req, res) => {
    const { userId } = parse(userParams, req.params);
    const { month } = parse(monthQuery, req.query);
    res.json(await zimmedarDays(currentUser(req), userId, month));
  });

  /** Every Gaon in scope with filters (CTO 17 Nov 2026). */
  router.get('/villages', async (req, res) => {
    res.json(await browseVillages(currentUser(req), parse(villageBrowseQuery, req.query)));
  });

  /** The Gaon list as Excel, with the same filters (CTO 17 Nov 2026). */
  router.get('/villages/export.xlsx', async (req, res) => {
    const { file, name } = await villagesExport(
      currentUser(req),
      parse(villageBrowseQuery, req.query),
    );
    res
      .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .set('Content-Disposition', `attachment; filename="${name}"`)
      .set('Cache-Control', 'no-store')
      .send(file);
  });

  /** Suba, Division and District units in scope, for the filters. */
  router.get('/units-tree', async (req, res) => {
    res.json({ units: await unitsTree(currentUser(req)) });
  });

  router.get('/export.xlsx', async (req, res) => {
    const { file, name } = await dashExport(currentUser(req), parse(exportQuery, req.query));
    res
      .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .set('Content-Disposition', `attachment; filename="${name}"`)
      .set('Cache-Control', 'no-store')
      .send(file);
  });

  return router;
}
