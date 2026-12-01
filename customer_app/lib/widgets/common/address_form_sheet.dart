import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../core/constants/app_colors.dart';
import '../../core/constants/app_dimensions.dart';
import '../../models/user_model.dart';
import '../../providers/location_provider.dart';

/// Unified Add / Edit Delivery Address bottom sheet matching the Website fields:
/// Tag (Home / Work / Other), House / Flat / Block / Street *,
/// Landmark / Area (Optional), City *, and Pincode *.
Future<void> showUnifiedAddressFormSheet({
  required BuildContext context,
  required LocationProvider location,
  AddressModel? existingAddress,
  bool showDefaultCheckbox = false,
  bool showDeleteButton = false,
  String? title,
  String? submitLabel,
  VoidCallback? onSaved,
  VoidCallback? onDeleted,
}) async {
  final isEditing = existingAddress != null;
  final List<String> tags = (isEditing && existingAddress.tag == 'Office')
      ? ['Home', 'Office', 'Work', 'Other']
      : ['Home', 'Work', 'Other'];

  String selectedTag = isEditing && existingAddress.tag.isNotEmpty
      ? existingAddress.tag
      : 'Home';

  final line1Controller = TextEditingController(text: existingAddress?.line1 ?? '');
  final initialLine2 = (existingAddress?.line2 ?? '').trim().isNotEmpty
      ? existingAddress!.line2!
      : (existingAddress?.landmark ?? '');
  final line2Controller = TextEditingController(text: initialLine2);
  final cityController = TextEditingController(
    text: isEditing && existingAddress.city.trim().isNotEmpty
        ? existingAddress.city.trim()
        : '',
  );
  final pincodeController = TextEditingController(text: existingAddress?.pincode ?? '');

  bool isDefault = isEditing
      ? existingAddress.isDefault
      : location.savedAddresses.isEmpty;
  bool isSaving = false;

  await showModalBottomSheet(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    backgroundColor: Colors.transparent,
    builder: (ctx) {
      return StatefulBuilder(
        builder: (modalContext, setModalState) {
          final bottomPadding = (MediaQuery.of(ctx).viewInsets.bottom > 0
                  ? MediaQuery.of(ctx).viewInsets.bottom
                  : MediaQuery.of(ctx).viewPadding.bottom) +
              AppDimensions.spaceLg;

          void showValidationError(String msg) {
            ScaffoldMessenger.of(ctx).showSnackBar(
              SnackBar(
                content: Text(msg),
                behavior: SnackBarBehavior.floating,
              ),
            );
          }

          return Container(
            decoration: const BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.vertical(
                top: Radius.circular(AppDimensions.radiusXl),
              ),
            ),
            padding: EdgeInsets.only(
              left: AppDimensions.spaceLg,
              right: AppDimensions.spaceLg,
              top: AppDimensions.spaceMd,
              bottom: bottomPadding,
            ),
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Center(
                    child: Container(
                      width: 40,
                      height: 4,
                      decoration: BoxDecoration(
                        color: Colors.grey.shade300,
                        borderRadius: BorderRadius.circular(2),
                      ),
                    ),
                  ),
                  const SizedBox(height: 12),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text(
                        title ?? (isEditing ? 'Edit Delivery Address' : 'Add Delivery Address'),
                        style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
                      ),
                      IconButton(
                        icon: const Icon(Icons.close_rounded),
                        onPressed: () => Navigator.pop(ctx),
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),

                  const Text(
                    'Save Address As',
                    style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: AppColors.textSecondary),
                  ),
                  const SizedBox(height: 6),
                  Row(
                    children: tags.map((tag) {
                      final isSelected = selectedTag == tag;
                      return Padding(
                        padding: const EdgeInsets.only(right: 8),
                        child: ChoiceChip(
                          label: Text(tag),
                          selected: isSelected,
                          selectedColor: AppColors.primaryLight,
                          labelStyle: TextStyle(
                            color: isSelected ? AppColors.primaryMaroon : AppColors.textPrimary,
                            fontWeight: isSelected ? FontWeight.bold : FontWeight.normal,
                          ),
                          onSelected: (_) => setModalState(() => selectedTag = tag),
                        ),
                      );
                    }).toList(),
                  ),
                  const SizedBox(height: 12),

                  // House / Flat / Block / Street *
                  TextField(
                    controller: line1Controller,
                    textCapitalization: TextCapitalization.sentences,
                    decoration: InputDecoration(
                      labelText: 'House / Flat / Block / Street *',
                      hintText: 'e.g. Flat 302, Shivalik Heights, Harmu Road',
                      filled: true,
                      fillColor: AppColors.surfaceSubtle,
                      border: OutlineInputBorder(
                        borderRadius: AppDimensions.roundedMd,
                        borderSide: const BorderSide(color: AppColors.borderHairline),
                      ),
                      enabledBorder: OutlineInputBorder(
                        borderRadius: AppDimensions.roundedMd,
                        borderSide: const BorderSide(color: AppColors.borderHairline),
                      ),
                    ),
                  ),
                  const SizedBox(height: 10),

                  // Landmark / Area (Optional)
                  TextField(
                    controller: line2Controller,
                    textCapitalization: TextCapitalization.sentences,
                    decoration: InputDecoration(
                      labelText: 'Landmark / Area (Optional)',
                      hintText: 'e.g. Near Kishore Ganj Chowk',
                      filled: true,
                      fillColor: AppColors.surfaceSubtle,
                      border: OutlineInputBorder(
                        borderRadius: AppDimensions.roundedMd,
                        borderSide: const BorderSide(color: AppColors.borderHairline),
                      ),
                      enabledBorder: OutlineInputBorder(
                        borderRadius: AppDimensions.roundedMd,
                        borderSide: const BorderSide(color: AppColors.borderHairline),
                      ),
                    ),
                  ),
                  const SizedBox(height: 10),

                  // City * & Pincode *
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: cityController,
                          textCapitalization: TextCapitalization.words,
                          decoration: InputDecoration(
                            labelText: 'City *',
                            hintText: 'e.g. Ranchi',
                            filled: true,
                            fillColor: AppColors.surfaceSubtle,
                            border: OutlineInputBorder(
                              borderRadius: AppDimensions.roundedMd,
                              borderSide: const BorderSide(color: AppColors.borderHairline),
                            ),
                            enabledBorder: OutlineInputBorder(
                              borderRadius: AppDimensions.roundedMd,
                              borderSide: const BorderSide(color: AppColors.borderHairline),
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: pincodeController,
                          keyboardType: TextInputType.number,
                          maxLength: 6,
                          inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                          decoration: InputDecoration(
                            counterText: '',
                            labelText: 'Pincode *',
                            hintText: 'e.g. 834001',
                            filled: true,
                            fillColor: AppColors.surfaceSubtle,
                            border: OutlineInputBorder(
                              borderRadius: AppDimensions.roundedMd,
                              borderSide: const BorderSide(color: AppColors.borderHairline),
                            ),
                            enabledBorder: OutlineInputBorder(
                              borderRadius: AppDimensions.roundedMd,
                              borderSide: const BorderSide(color: AppColors.borderHairline),
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),

                  if (showDefaultCheckbox) ...[
                    const SizedBox(height: 8),
                    CheckboxListTile(
                      contentPadding: EdgeInsets.zero,
                      title: const Text(
                        'Set as default delivery address',
                        style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
                      ),
                      value: isDefault,
                      activeColor: AppColors.primaryMaroon,
                      onChanged: (val) => setModalState(() => isDefault = val ?? false),
                      controlAffinity: ListTileControlAffinity.leading,
                    ),
                  ],

                  const SizedBox(height: 16),

                  Row(
                    children: [
                      if (isEditing && showDeleteButton) ...[
                        OutlinedButton(
                          style: OutlinedButton.styleFrom(
                            foregroundColor: Colors.red,
                            side: const BorderSide(color: Colors.red),
                            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                            shape: RoundedRectangleBorder(borderRadius: AppDimensions.roundedMd),
                          ),
                          onPressed: isSaving
                              ? null
                              : () async {
                                  await location.deleteAddress(existingAddress.id);
                                  if (ctx.mounted) Navigator.pop(ctx);
                                  onDeleted?.call();
                                },
                          child: const Icon(Icons.delete_outline_rounded, color: Colors.red),
                        ),
                        const SizedBox(width: 10),
                      ],
                      Expanded(
                        child: SizedBox(
                          height: 48,
                          child: ElevatedButton(
                            style: ElevatedButton.styleFrom(
                              backgroundColor: AppColors.primaryMaroon,
                              foregroundColor: Colors.white,
                              shape: RoundedRectangleBorder(borderRadius: AppDimensions.roundedMd),
                            ),
                            onPressed: isSaving
                                ? null
                                : () async {
                                    final l1 = line1Controller.text.trim();
                                    final l2 = line2Controller.text.trim();
                                    final city = cityController.text.trim();
                                    final pin = pincodeController.text.replaceAll(RegExp(r'\D'), '').trim();

                                    if (l1.isEmpty) {
                                      showValidationError('Please enter House / Flat / Block / Street');
                                      return;
                                    }
                                    if (city.isEmpty) {
                                      showValidationError('Please enter your city');
                                      return;
                                    }
                                    if (pin.length != 6 || int.tryParse(pin) == null) {
                                      showValidationError('Please enter a valid 6-digit pincode');
                                      return;
                                    }

                                    setModalState(() => isSaving = true);

                                    if (isEditing) {
                                      await location.editAddress(
                                        id: existingAddress.id,
                                        tag: selectedTag,
                                        line1: l1,
                                        line2: l2.isNotEmpty ? l2 : null,
                                        landmark: l2.isNotEmpty ? l2 : null,
                                        city: city,
                                        pincode: pin,
                                        isDefault: isDefault,
                                      );
                                    } else {
                                      await location.addAddress(
                                        tag: selectedTag,
                                        line1: l1,
                                        line2: l2.isNotEmpty ? l2 : null,
                                        landmark: l2.isNotEmpty ? l2 : null,
                                        city: city,
                                        pincode: pin,
                                        isDefault: isDefault,
                                      );
                                    }

                                    if (ctx.mounted) Navigator.pop(ctx);
                                    onSaved?.call();
                                  },
                            child: isSaving
                                ? const SizedBox(
                                    width: 20,
                                    height: 20,
                                    child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2),
                                  )
                                : Text(
                                    submitLabel ?? (isEditing ? 'Update Address' : 'Save Address'),
                                    style: const TextStyle(fontWeight: FontWeight.w800, color: Colors.white),
                                  ),
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          );
        },
      );
    },
  );
}
