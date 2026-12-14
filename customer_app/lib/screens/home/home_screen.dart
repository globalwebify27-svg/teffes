import 'dart:async';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../core/constants/app_colors.dart';
import '../../core/constants/app_dimensions.dart';
import '../../core/utils/page_transitions.dart';
import '../../models/product_model.dart';
import '../../providers/products_provider.dart';
import '../../providers/location_provider.dart';
import '../../widgets/common/category_card.dart';
import '../../widgets/common/location_header.dart';
import '../../widgets/common/product_card.dart';
import '../../widgets/common/promo_banner.dart';
import '../../widgets/common/search_input_bar.dart';
import '../../widgets/common/super_offer_card.dart';
import '../../widgets/common/brand_watermark_footer.dart';
import '../../widgets/common/running_announcement_bar.dart';
import '../../widgets/common/promotional_popup_dialog.dart';
import '../category/category_listing_screen.dart';
import '../product_details/product_details_screen.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  static bool _hasPromptedLocationThisSession = false;
  final TextEditingController _searchController = TextEditingController();
  final FocusNode _searchFocusNode = FocusNode();
  Timer? _debounce;
  String _activeQuery = '';

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _checkLocationPrompt();
    });
  }

  Future<void> _checkLocationPrompt() async {
    if (!mounted) return;
    // Wait slightly to let SharedPreferences load saved address if available
    await Future.delayed(const Duration(milliseconds: 350));
    if (!mounted) return;
    final locationProvider = Provider.of<LocationProvider>(context, listen: false);
    if (!locationProvider.hasSelectedAddress && !_hasPromptedLocationThisSession) {
      _hasPromptedLocationThisSession = true;
      await showInitialLocationPrompt(context, locationProvider);
    }
    // Check and display active Super Admin promotional popup after location prompt finishes
    if (mounted) {
      await PromotionalPopupDialog.checkAndShow(context);
    }
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _searchController.dispose();
    _searchFocusNode.dispose();
    super.dispose();
  }

  void _unfocusSearch() {
    _searchFocusNode.unfocus();
    FocusScope.of(context).unfocus();
    FocusManager.instance.primaryFocus?.unfocus();
  }

  Future<void> _navigateTo(Widget page) async {
    _unfocusSearch();
    await Navigator.of(context).push(SmoothPageRoute(page: page));
    if (mounted) {
      _unfocusSearch();
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) {
          _unfocusSearch();
        }
      });
    }
  }

  void _onSearchChanged(String query) {
    if (_debounce?.isActive ?? false) _debounce!.cancel();
    _debounce = Timer(const Duration(milliseconds: 300), () {
      if (mounted) {
        setState(() {
          _activeQuery = query.trim();
        });
      }
    });
  }

  void _clearSearch() {
    _searchController.clear();
    _unfocusSearch();
    setState(() {
      _activeQuery = '';
    });
  }

  @override
  Widget build(BuildContext context) {
    final productsProvider = context.watch<ProductsProvider>();
    final locationProvider = context.watch<LocationProvider>();
    final categories = productsProvider.categories;
    final chickenCuts = productsProvider.homeChickenCuts;
    final fishCuts = productsProvider.homeFishCuts;
    final muttonCuts = productsProvider.homeMuttonCuts;
    final marinatedCuts = productsProvider.marinatedCuts;
    final searchResults = _activeQuery.isNotEmpty
        ? productsProvider.searchAllProducts(_activeQuery)
        : <ProductModel>[];

    return Scaffold(
      backgroundColor: AppColors.surfacePorcelain,
      body: GestureDetector(
        onTap: _unfocusSearch,
        behavior: HitTestBehavior.translucent,
        child: SafeArea(
          child: RefreshIndicator(
            color: AppColors.primaryMaroon,
            onRefresh: () => productsProvider.fetchCatalog(),
            child: SingleChildScrollView(
              keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
              physics: const AlwaysScrollableScrollPhysics(parent: BouncingScrollPhysics()),
              padding: const EdgeInsets.only(bottom: 100),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // 1. Top Location Header (Home ⌄ + Address + Bell)
                  const LocationHeader(),

                  // Upfront Outside Delivery Range Warning Banner (No emojis)
                  if (locationProvider.isOutOfDeliveryRadius)
                    Container(
                      margin: const EdgeInsets.symmetric(horizontal: AppDimensions.spaceMd, vertical: 6),
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: const Color(0xFFFFFBEB),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: const Color(0xFFFDE68A)),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              const Icon(Icons.location_off_outlined, size: 20, color: Color(0xFFB45309)),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Text(
                                  locationProvider.activeDistanceKm != null
                                      ? 'Outside Delivery Range (${locationProvider.activeDistanceKm!.toStringAsFixed(1)} km away)'
                                      : 'Outside 10 KM Delivery Range',
                                  style: const TextStyle(
                                    fontWeight: FontWeight.w800,
                                    fontSize: 13,
                                    color: Color(0xFF92400E),
                                  ),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 5),
                          const Text(
                            'We deliver fresh cuts within 10 km of our store. Switch to Store Pickup or select a delivery address closer to our store.',
                            style: TextStyle(
                              fontSize: 12,
                              color: Color(0xFFB45309),
                              height: 1.35,
                            ),
                          ),
                        ],
                      ),
                    ),

                  // 2. Running Marquee Announcement Bar (Live Store Alert & Updates)
                  const RunningAnnouncementBar(),

                  // 3. Search Bar - Active on Home screen with Debounce
                  SearchInputBar(
                    controller: _searchController,
                    focusNode: _searchFocusNode,
                    readOnly: false,
                    hintText: 'Search all meats, cuts, chicken, mutton...',
                    onChanged: _onSearchChanged,
                  ),
                  const SizedBox(height: 6),

                // If user is searching on Home, show Search Results view
                if (_activeQuery.isNotEmpty) ...[
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: AppDimensions.spaceMd, vertical: 8),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(
                          'Found ${searchResults.length} items for "$_activeQuery"',
                          style: Theme.of(context).textTheme.titleSmall?.copyWith(
                                fontWeight: FontWeight.w700,
                                color: AppColors.textPrimary,
                              ),
                        ),
                        TextButton(
                          onPressed: _clearSearch,
                          style: TextButton.styleFrom(
                            padding: EdgeInsets.zero,
                            minimumSize: const Size(50, 30),
                            tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                          ),
                          child: const Text(
                            'Clear',
                            style: TextStyle(
                              color: AppColors.primaryMaroon,
                              fontWeight: FontWeight.w700,
                              fontSize: 13,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (searchResults.isEmpty)
                    Container(
                      padding: const EdgeInsets.symmetric(vertical: 40, horizontal: 20),
                      alignment: Alignment.center,
                      child: Column(
                        children: [
                          const Icon(Icons.search_off_rounded, size: 52, color: AppColors.textMuted),
                          const SizedBox(height: 12),
                          Text(
                            'No products matching "$_activeQuery"',
                            style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15),
                          ),
                          const SizedBox(height: 4),
                          const Text(
                            'Try searching for chicken, mutton, fish, keema, or marinated',
                            style: TextStyle(color: AppColors.textSecondary, fontSize: 12),
                          ),
                        ],
                      ),
                    )
                  else
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: AppDimensions.spaceMd),
                      child: GridView.builder(
                        shrinkWrap: true,
                        physics: const NeverScrollableScrollPhysics(),
                        gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                          crossAxisCount: 2,
                          crossAxisSpacing: 12,
                          mainAxisSpacing: 14,
                          mainAxisExtent: 235,
                        ),
                        itemCount: searchResults.length,
                        itemBuilder: (context, index) {
                          final product = searchResults[index];
                          return ProductCard(
                            product: product,
                            layout: ProductCardLayout.compactGrid,
                            onTap: () => _navigateTo(ProductDetailsScreen(product: product)),
                          );
                        },
                      ),
                    ),
                ] else ...[
                  // 3. Crispy Treaty Binge Promo Banner
                  PromoBanner(
                    onShopNow: () {
                      productsProvider.selectCategory('chicken');
                      _navigateTo(const CategoryListingScreen());
                    },
                  ),
                  const SizedBox(height: AppDimensions.spaceMd),

                  // 4. Shop by Categories Section
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: AppDimensions.spaceMd),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Shop by categories',
                          style: Theme.of(context).textTheme.headlineMedium?.copyWith(
                                fontSize: 18,
                                fontWeight: FontWeight.w800,
                                color: AppColors.textPrimary,
                              ),
                        ),
                        const SizedBox(height: 1),
                        Text(
                          'Freshest meat just for you',
                          style: Theme.of(context).textTheme.bodySmall?.copyWith(
                                fontSize: 12,
                                color: AppColors.textSecondary,
                              ),
                        ),
                        const SizedBox(height: 12),

                        // 2x2 Category Grid
                        GridView.builder(
                          shrinkWrap: true,
                          physics: const NeverScrollableScrollPhysics(),
                          gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                            crossAxisCount: 2,
                            crossAxisSpacing: 12,
                            mainAxisSpacing: 12,
                            childAspectRatio: 1.45,
                          ),
                          itemCount: categories.length,
                          itemBuilder: (context, index) {
                            final cat = categories[index];
                            return CategoryCard(
                              category: cat,
                              onTap: () {
                                productsProvider.selectCategory(cat.key);
                                _navigateTo(const CategoryListingScreen());
                              },
                            );
                          },
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: AppDimensions.spaceMd),

                  // 5. Super Offer Banner (Super Admin configured or fallback latest active offer)
                  if (productsProvider.superOffer != null) ...[
                    SuperOfferCard(offer: productsProvider.superOffer!),
                    const SizedBox(height: AppDimensions.spaceLg),
                  ],

                  // 5. Fresh Chicken Cuts Section (4 items)
                  _buildProductSection(
                    context: context,
                    title: 'Fresh Chicken Cuts',
                    subtitle: 'Antibiotic-free, freshly cut today',
                    categoryKey: 'chicken',
                    products: chickenCuts,
                    productsProvider: productsProvider,
                  ),
                  const SizedBox(height: AppDimensions.spaceLg),

                  // 6. Fresh Fish & Seafood Section (2 items)
                  _buildProductSection(
                    context: context,
                    title: 'Fresh Fish & Seafood',
                    subtitle: 'Daily chemical-free catch, cleaned & fresh',
                    categoryKey: 'fish-seafood',
                    products: fishCuts,
                    productsProvider: productsProvider,
                  ),
                  const SizedBox(height: AppDimensions.spaceLg),

                  // 7. Fresh Mutton Cuts Section (2 items with new heading)
                  _buildProductSection(
                    context: context,
                    title: 'Fresh Mutton Cuts',
                    subtitle: 'Tender pasture-raised rich cuts',
                    categoryKey: 'mutton',
                    products: muttonCuts,
                    productsProvider: productsProvider,
                  ),

                  if (marinatedCuts.isNotEmpty) ...[
                    const SizedBox(height: AppDimensions.spaceLg),
                    // 6. Marinated Cuts Section
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: AppDimensions.spaceMd),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            crossAxisAlignment: CrossAxisAlignment.end,
                            children: [
                              Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    'Marinated Cuts',
                                    style: Theme.of(context).textTheme.headlineMedium?.copyWith(
                                          fontSize: 18,
                                          fontWeight: FontWeight.w800,
                                          color: AppColors.textPrimary,
                                        ),
                                  ),
                                  const SizedBox(height: 1),
                                  Text(
                                    'Ready-to-cook spiced meats & fresh seafood',
                                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                                          fontSize: 12,
                                          color: AppColors.textSecondary,
                                        ),
                                  ),
                                ],
                              ),
                              GestureDetector(
                                onTap: () {
                                  productsProvider.selectCategory('marinated');
                                  _navigateTo(const CategoryListingScreen());
                                },
                                child: const Text(
                                  'View all',
                                  style: TextStyle(
                                    color: AppColors.primaryMaroon,
                                    fontSize: 12,
                                    fontWeight: FontWeight.w800,
                                  ),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 12),

                          GridView.builder(
                            shrinkWrap: true,
                            physics: const NeverScrollableScrollPhysics(),
                            gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                              crossAxisCount: 2,
                              crossAxisSpacing: 12,
                              mainAxisSpacing: 14,
                              mainAxisExtent: 235,
                            ),
                            itemCount: marinatedCuts.length,
                            itemBuilder: (context, index) {
                              final product = marinatedCuts[index];
                              return ProductCard(
                                product: product,
                                layout: ProductCardLayout.compactGrid,
                                onTap: () => _navigateTo(ProductDetailsScreen(product: product)),
                              );
                            },
                          ),
                        ],
                      ),
                    ),
                  ],
                ],

                // Brand Watermark Footer (visible upon scrolling down to bottom - Blinkit style)
                BrandWatermarkFooter(
                  onExploreAllTap: () => _navigateTo(const CategoryListingScreen()),
                ),
              ],
            ),
          ),
        ),
      ),
    ),
  );
  }

  Widget _buildProductSection({
    required BuildContext context,
    required String title,
    required String subtitle,
    required String categoryKey,
    required List<ProductModel> products,
    required ProductsProvider productsProvider,
  }) {
    if (products.isEmpty) return const SizedBox.shrink();

    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: AppDimensions.spaceMd),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: Theme.of(context).textTheme.headlineMedium?.copyWith(
                          fontSize: 18,
                          fontWeight: FontWeight.w800,
                          color: AppColors.textPrimary,
                        ),
                  ),
                  const SizedBox(height: 1),
                  Text(
                    subtitle,
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          fontSize: 12,
                          color: AppColors.textSecondary,
                        ),
                  ),
                ],
              ),
              GestureDetector(
                onTap: () {
                  productsProvider.selectCategory(categoryKey);
                  _navigateTo(const CategoryListingScreen());
                },
                child: const Text(
                  'View all',
                  style: TextStyle(
                    color: AppColors.primaryMaroon,
                    fontSize: 12,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          GridView.builder(
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
              crossAxisCount: 2,
              crossAxisSpacing: 12,
              mainAxisSpacing: 14,
              mainAxisExtent: 235,
            ),
            itemCount: products.length,
            itemBuilder: (context, index) {
              final product = products[index];
              return ProductCard(
                product: product,
                layout: ProductCardLayout.compactGrid,
                onTap: () => _navigateTo(ProductDetailsScreen(product: product)),
              );
            },
          ),
        ],
      ),
    );
  }
}

