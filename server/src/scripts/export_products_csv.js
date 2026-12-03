const fs = require('fs');
const path = require('path');
const { getFirestoreInstance } = require('../config/firebase');

(async () => {
  try {
    const db = getFirestoreInstance();
    const snap = await db.collection('products').get();
    console.log(`Fetched ${snap.size} products from Firestore.`);

    const escapeCsv = (val) => {
      if (val === undefined || val === null) return '';
      if (Array.isArray(val)) val = val.join('; ');
      if (typeof val === 'object') val = JSON.stringify(val);
      let str = String(val).replace(/[\r\n]+/g, ' ').trim();
      if (str.includes(',') || str.includes('"') || str.includes(';')) {
        str = '"' + str.replace(/"/g, '""') + '"';
      }
      return str;
    };

    const headers = [
      'id',
      'name',
      'hindiName',
      'category',
      'categoryLabel',
      'price',
      'originalPrice',
      'inStock',
      'netWeight',
      'grossWeight',
      'cutType',
      'pieces',
      'serves',
      'badge',
      'isBestseller',
      'isRecommended',
      'cookingTime',
      'rating',
      'ratingCount',
      'image',
      'description',
      'createdAt',
      'updatedAt'
    ];

    const rows = [headers.join(',')];

    snap.docs.forEach((doc) => {
      const d = doc.data();
      const row = [
        escapeCsv(d.id || doc.id),
        escapeCsv(d.name),
        escapeCsv(d.hindiName),
        escapeCsv(d.category),
        escapeCsv(d.categoryLabel),
        escapeCsv(d.price),
        escapeCsv(d.originalPrice),
        escapeCsv(d.inStock !== false ? 'true' : 'false'),
        escapeCsv(d.netWeight),
        escapeCsv(d.grossWeight),
        escapeCsv(d.cutType),
        escapeCsv(d.pieces),
        escapeCsv(d.serves),
        escapeCsv(d.badge),
        escapeCsv(d.isBestseller ? 'true' : 'false'),
        escapeCsv(d.isRecommended ? 'true' : 'false'),
        escapeCsv(d.cookingTime),
        escapeCsv(d.rating || 0),
        escapeCsv(d.ratingCount || 0),
        escapeCsv(d.image),
        escapeCsv(d.description),
        escapeCsv(d.createdAt),
        escapeCsv(d.updatedAt)
      ];
      rows.push(row.join(','));
    });

    const csvContent = rows.join('\r\n');

    const targetPaths = [
      'D:\\teffes\\products_export.csv',
      'D:\\teffes\\teffes\\products_export.csv',
      'C:\\Users\\jhasa\\.gemini\\antigravity\\brain\\4b789ed2-d98e-479a-9d70-17dcdb7d129f\\products_export.csv'
    ];

    for (const targetPath of targetPaths) {
      try {
        fs.writeFileSync(targetPath, csvContent, 'utf8');
        console.log(`Successfully generated CSV at: ${targetPath} (${fs.statSync(targetPath).size} bytes)`);
      } catch (err) {
        console.error(`Failed to write to ${targetPath}:`, err.message);
      }
    }

    process.exit(0);
  } catch (error) {
    console.error('Error exporting products to CSV:', error);
    process.exit(1);
  }
})();
