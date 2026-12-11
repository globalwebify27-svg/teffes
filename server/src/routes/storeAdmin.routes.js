const { Router } = require('express');
const { protect, authorize } = require('../middlewares/auth');
const {
  getDashboardOverview,
  getOrders,
  updateOrderStatus,
  delayPrepTime,
  getInventory,
  updateInventoryItem,
  transferDefreezeStock,
  recordInventoryWaste,
  getInventoryHistory,
  getStoreCustomers,
  getCustomerOrderHistory,
  exportStoreCustomers,
  getDeliverySlots,
  updateDeliverySlot,
  getReturnRequests,
  updateReturnStatus,
  assignRiderToReturnRequest,
  verifyReturnOtp,
  getRiders,
  getRiderTracking,
  assignRiderToOrder,
  getStoreStatus,
  updateStoreStatus,
  getStoreSchedules,
  setStoreSchedule,
  shiftHolidayOrders,
  removeStoreSchedule,
  getStoreRemittances,
  confirmRemittance,
  collectRiderCash,
  checkBatchFeasibility,
  createDeliveryBatch,
  getStoreBatchSettings,
  updateStoreBatchSettings,
  createManualOrder,
  modifyOrderItems,
  getStorePayments,
  exportStorePayments,
} = require('../controllers/storeAdmin.controller');

const router = Router();

// Protect all store-admin endpoints: allowed for storeadmin, superadmin, admin
router.use(protect, authorize('storeadmin', 'superadmin', 'admin'));

// Store Live Status & Timings
router.get('/store-status', getStoreStatus);
router.patch('/store-status', updateStoreStatus);

// Operating Schedule & Special Hours (Half-Day, Late Opening, Custom Dates)
router.get('/schedule', getStoreSchedules);
router.post('/schedule', setStoreSchedule);
router.post('/schedule/shift-holiday-orders', shiftHolidayOrders);
router.delete('/schedule/:date', removeStoreSchedule);

// 1. Dashboard
router.get('/dashboard', getDashboardOverview);

// 2. Orders & Delivery Batches
router.get('/orders', getOrders);
router.post('/orders/create-manual', createManualOrder);
router.patch('/orders/:id/status', updateOrderStatus);
router.post('/orders/:id/delay-prep', delayPrepTime);
router.patch('/orders/:id/modify-items', modifyOrderItems);
router.patch('/orders/:id/assign-rider', assignRiderToOrder);

// Multi-Order Delivery Batches
router.post('/batches/check-feasibility', checkBatchFeasibility);
router.post('/batches/assign', createDeliveryBatch);
router.get('/batches/settings', getStoreBatchSettings);
router.patch('/batches/settings', updateStoreBatchSettings);

// 3. Inventory
router.get('/inventory', getInventory);
router.patch('/inventory/:id', updateInventoryItem);
router.post('/inventory/transfer', transferDefreezeStock);
router.post('/inventory/waste', recordInventoryWaste);
router.get('/inventory/history', getInventoryHistory);

// 4. Customers
router.get('/customers/export', exportStoreCustomers);
router.get('/customers/:phone/orders', getCustomerOrderHistory);
router.get('/customers', getStoreCustomers);

// 5. Delivery Slots
router.get('/slots', getDeliverySlots);
router.patch('/slots/:id', updateDeliverySlot);

// 6. Returns & Exchange
router.get('/returns', getReturnRequests);
router.patch('/returns/:id/status', updateReturnStatus);
router.patch('/returns/:id/assign-rider', assignRiderToReturnRequest);
router.post('/returns/:id/verify-otp', verifyReturnOtp);

// 7. Riders & Fleet Remittances
const { getRiderAppMetadata } = require('../controllers/riderApp.controller');
router.get('/rider-app', getRiderAppMetadata);
router.get('/riders', getRiders);
router.get('/riders/:id/tracking', getRiderTracking);
router.get('/remittances', getStoreRemittances);
router.post('/remittances/collect', collectRiderCash);
router.patch('/remittances/:id/confirm', confirmRemittance);

// 8. Cross-Selling Items Management
const {
  getAdminCrossSellItems,
  createCrossSellItem,
  updateCrossSellItem,
  deleteCrossSellItem,
} = require('../controllers/crossSell.controller');

router.get('/cross-sell', getAdminCrossSellItems);
router.post('/cross-sell', createCrossSellItem);
router.put('/cross-sell/:id', updateCrossSellItem);
router.patch('/cross-sell/:id', updateCrossSellItem);
router.delete('/cross-sell/:id', deleteCrossSellItem);

// 9. Store-to-Store Inventory Transfers
router.use('/transfers', require('./transfer.routes'));

// 10. Payments Ledger & Accounting (CA Export)
router.get('/payments/export', exportStorePayments);
router.get('/payments', getStorePayments);

module.exports = router;
