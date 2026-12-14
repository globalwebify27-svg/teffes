const { Router } = require('express');
const { protect, authorize } = require('../middlewares/auth');
const {
  getPlatformDashboard,
  getStores,
  createStore,
  updateStore,
  deleteStore,
  getStoreAdmins,
  createStoreAdmin,
  updateStoreAdmin,
  deleteStoreAdmin,
  getRiders,
  createRider,
  updateRider,
  deleteRider,
  getPlatformCustomers,
  getCustomerOrderHistory,
  exportPlatformCustomers,
  getCoupons,
  createCoupon,
  updateCoupon,
  deleteCoupon,
  setSuperOffer,
  getAllOrders,
  exportPlatformOrders,
  getSettings,
  getTierSettings,
  updateTierSettings,
  getInventoryHistory,
  getSuperAdminPaymentSettings,
  updateSuperAdminPaymentSettings,
  getPlatformPayments,
  exportPlatformPayments,
} = require('../controllers/superAdmin.controller');

const router = Router();

// Protect all super-admin endpoints: strictly allowed for superadmin and admin
router.use(protect, authorize('superadmin', 'admin'));

// 1. Dashboard Overview
router.get('/dashboard', getPlatformDashboard);

// 2. Stores
router.get('/stores', getStores);
router.post('/stores', createStore);
router.put('/stores/:id', updateStore);
router.delete('/stores/:id', deleteStore);

// 3. Store Admins
router.get('/store-admins', getStoreAdmins);
router.post('/store-admins', createStoreAdmin);
router.put('/store-admins/:id', updateStoreAdmin);
router.delete('/store-admins/:id', deleteStoreAdmin);

// 4. Riders
router.get('/riders', getRiders);
router.post('/riders', createRider);
router.put('/riders/:id', updateRider);
router.delete('/riders/:id', deleteRider);

// 4b. Rider APK Distribution (Super Admin Upload / Replace & Metadata)
const {
  handleApkMultipart,
  handleChunkMultipart,
  getRiderAppMetadata,
  uploadRiderAppRelease,
  initRiderApkChunkUpload,
  uploadRiderApkChunk,
  completeRiderApkChunkUpload,
} = require('../controllers/riderApp.controller');

router.get('/rider-app', getRiderAppMetadata);
router.post('/rider-app', handleApkMultipart, uploadRiderAppRelease);
router.post('/rider-app/chunk-init', initRiderApkChunkUpload);
router.post('/rider-app/chunk', handleChunkMultipart, uploadRiderApkChunk);
router.post('/rider-app/chunk-complete', completeRiderApkChunkUpload);

// 5. Customers
router.get('/customers/export', exportPlatformCustomers);
router.get('/customers/:phone/orders', getCustomerOrderHistory);
router.get('/customers', getPlatformCustomers);

// 6. Coupons
router.get('/coupons', getCoupons);
router.post('/coupons', createCoupon);
router.put('/coupons/:id', updateCoupon);
router.delete('/coupons/:id', deleteCoupon);
router.put('/coupons/:id/super-offer', setSuperOffer);

// 7. Orders
router.get('/orders/export', exportPlatformOrders);
router.get('/orders', getAllOrders);

// 7b. Inventory Logs Platform-Wide
router.get('/inventory/history', getInventoryHistory);

// 8. Settings & Homepage SEO
const {
  getSuperAdminSeoSettings,
  updateSuperAdminSeoSettings,
} = require('../controllers/seo.controller');

router.get('/settings', getSettings);
router.get('/tier-settings', getTierSettings);
router.put('/tier-settings', updateTierSettings);
router.get('/payment-settings', getSuperAdminPaymentSettings);
router.put('/payment-settings', updateSuperAdminPaymentSettings);
router.get('/payments/export', exportPlatformPayments);
router.get('/payments', getPlatformPayments);
router.get('/seo', getSuperAdminSeoSettings);
router.put('/seo', updateSuperAdminSeoSettings);

// 9. Hero Banners
const {
  getAllBanners,
  createBanner,
  updateBanner,
  deleteBanner,
} = require('../controllers/banner.controller');

router.get('/banners', getAllBanners);
router.post('/banners', createBanner);
router.put('/banners/:id', updateBanner);
router.delete('/banners/:id', deleteBanner);

// 9b. Promotional Pop-ups & Announcements
const {
  getAllPopups,
  getPopupById,
  createPopup,
  updatePopup,
  deletePopup,
} = require('../controllers/popup.controller');

router.get('/popups', getAllPopups);
router.get('/popups/:id', getPopupById);
router.post('/popups', createPopup);
router.put('/popups/:id', updatePopup);
router.delete('/popups/:id', deletePopup);

// 10. Categories & Products
const {
  getCategories,
  createCategory,
  updateCategory,
  deleteCategory,
  getProducts,
  getProductById,
  createProduct,
  updateProduct,
  deleteProduct,
} = require('../controllers/product.controller');

router.get('/categories', getCategories);
router.post('/categories', createCategory);
router.put('/categories/:id', updateCategory);
router.delete('/categories/:id', deleteCategory);

router.get('/products', getProducts);
router.get('/products/:id', getProductById);
router.post('/products', createProduct);
router.put('/products/:id', updateProduct);
router.delete('/products/:id', deleteProduct);

// 11. Store Transfers
router.use('/transfers', require('./transfer.routes'));

module.exports = router;
