# קטלוג חלקי חילוף — VRF Parts Catalog

## מבנה הקבצים

```
📁 catalog/
  index.html          ← נקודת כניסה (CDN imports + Firebase init)
  README.md
  📁 js/
    constants.js      ← קבועים, INIT, DCOLS, DCATS
    firebase.js       ← כל קריאות Firebase (fbLoad, fbSave, fbHist …)
    helpers.js        ← פונקציות עזר + Modal + style atoms
    components.js     ← LoginScreen, HomeScreen, SidebarBrand, CartPanel, NotificationsPanel
    modals.js         ← WaEditorModal, MoveModal, CopyPartsModal, BulkMove/Delete, XlsImport, BrandMgr, ChangePwd
    ModelView.js      ← טבלת החלקים המלאה + מצב נייד
    backup.js         ← גיבוי מלא ZIP (נתונים + Excel + תמונות) ושחזור ממנו
    trash.js          ← סל מיחזור (מחיקה בטוחה + שחזור)
    excel_edit.js     ← עריכה מסיבית באקסל (ייצוא לעריכה + עדכון חזרה עם תצוגה מקדימה וביטול)
    App.js            ← קומפוננטת הבסיס, state, ניתוב, Firebase auto-save
```

## העלאה ל-GitHub Pages

1. העלה את כל התיקייה לריפוזיטורי GitHub
2. Settings → Pages → Branch: main / (root)
3. הכנס לכתובת `https://<username>.github.io/<repo>/`

## סיסמאות ברירת מחדל

| תפקיד | סיסמה |
|--------|--------|
| מנהל   | admin1234 |
| עורך   | editor1234 |
| צופה   | tadir123 |

> ניתן לשנות מההגדרות (🔑) לאחר כניסה כמנהל.

## Firebase

הפרויקט כבר מוגדר לחשבון Firebase של תדיראן.
לשינוי — ערוך את בלוק `firebase.initializeApp(...)` בתחילת `index.html`.

### סרגל צד — עריכה וסל מיחזור (מנהל)
- **✏️ עריכה** — מציג חצים ▲▼ להזזת מותגים, קטגוריות, תתי-קטגוריות ודגמים; ✏ לשינוי שם; 🗑 להעברה לסל מיחזור.
- **🗑️ סל מיחזור** — דגם / קטגוריה / תת-קטגוריה שנמחקו (גם במחיקה גורפת) נשמרים באוסף `trash` ב-Firestore ואפשר לשחזר אותם למקום המקורי או למחוק לצמיתות.

### גיבוי מלא (ZIP)
תפריט ⋮ → **גיבוי מלא (ZIP + תמונות)**: הקובץ כולל `backup-data.json` (כל הקטלוג), `parts-list.xlsx` ו-`images/` (תמונות לפי מותג / קטגוריה / דגם).
שחזור: תפריט ⋮ → **שחזור מגיבוי ZIP** (בוחרים את קובץ ה-ZIP כמו שהוא, בלי לחלץ).

### עריכה מסיבית באקסל
תפריט ⋮ → **עריכה מסיבית באקסל**: מורידים קובץ עם כל החלקים (כולל מזהים קבועים), עורכים, וטוענים חזרה. העדכון הוא לפי מזהה החלק, שום דבר לא נמחק, יש תצוגה מקדימה, ואפשר לבטל.
