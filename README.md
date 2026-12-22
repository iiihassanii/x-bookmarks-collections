# X Bookmarks Collections · 3.3.1

<div dir="rtl" lang="ar">

قد تعرض بعض الصور إصدارًا سابقًا.

إضافة لمتصفح Chrome لتنظيم محفوظات X في مجموعات ووسوم محلية. لا تحتاج إلى حساب إضافي، ولا تغيّر حفظ المنشورات في X عند تنظيمها محليًا.

**[افتح دليل التثبيت والاستخدام خطوة بخطوة](guide.html)** · **[English quick start](#english-quick-start)**

بعد فك ضغط ملف ZIP بالكامل، افتح `guide.html` في المتصفح. احتفظ بمجلد `screenshots` بجانب الدليل لتظهر الصور.

## تثبيت لأول مرة

1. استخدم **Google Chrome 140 أو أحدث**. للتحقق افتح `chrome://settings/help`.
2. فك ضغط ملف ZIP بالكامل في مكان ثابت. مجلد الإضافة `X-Bookmarks-Collections-Release` بجانب الدليل.
3. افتح `chrome://extensions`، فعّل **Developer mode**، واضغط **Load unpacked**. اختر مجلد `X-Bookmarks-Collections-Release` الذي يحتوي مباشرة على `manifest.json`.
4. في تبويب X سجّل الدخول وحدّث الصفحة. افتح **السجل، ثم المحفوظات** أو [محفوظات X](https://x.com/i/bookmarks) إذا كانت متاحة، ثم اضغط **المجموعات**.

![صفحة Chrome Extensions مع زر Load unpacked وبطاقة إصدار 3.3.1](screenshots/chrome-load-unpacked.png)

## التحديث مع الاحتفاظ بالبيانات

من **3.3.0**: أغلق Chrome وفك ضغط الإصدار الجديد في مكان مؤقت. انسخ كل محتويات الإصدار فوق محتويات **مجلد الإضافة المثبّت نفسه**. افتح ملف تعريف Chrome نفسه واضغط **Reload** على بطاقة الإضافة. تحقق من **3.3.1** ثم حدّث X. لا تحذف الإضافة ولا تنقل مجلدها ولا تحمّل نسخة ثانية. لم يُختبر التحديث المباشر من إصدارات أقدم من 3.3.0 أو الرجوع إلى إصدار سابق.

## أين أجد كل شيء؟

- **المجموعات:** أنشئ مجموعة واخترها من البطاقة. أعد التسمية أو احذف المجموعة من **إعدادات المجموعة**. لا يؤدي حذف المجموعة إلى إلغاء الحفظ في X. من نافذة «نقل إلى مجموعة»، يمكنك اختيار «إضافة مجموعة» وإنشاؤها مع نقل المنشور إليها مباشرة.
- **ترس البطاقة:** تحديد كمقروء أو غير مقروء، تعديل الوسوم، وأرشفة أو استعادة. تبقى شارة القراءة ظاهرة.
- **القراءة لاحقًا:** زر **تحديد الكل كمقروء** يعرض العدد ويطلب تأكيدًا. يشمل ما تخفيه المرشّحات، ولا يمسّ المؤرشفة أو الوسوم أو المجموعات أو X.
- **إدارة الوسوم:** اختر لونًا وأيقونة، واستخدم مرشّح اسم الوسم أو لونه. تعديل اسم الوسم أو مظهره لا يغيّر المحفوظات المرتبطة به.
- **الإعدادات:** من أسفل الشريط الجانبي اختر تلقائي أو العربية أو English ثم تطبيق. لا يتغيّر إعداد لغة X نفسه.
- **النسخ الاحتياطي والاستعادة:** احفظ ملف JSON في مكان خاص. الملف غير مشفّر، والاستعادة محلية وللحساب والنطاق نفسيهما، بعد المعاينة والتأكيد. النسخ التي تحتوي مظهر الوسوم تتطلب 3.2.0 أو أحدث.

![ترس المحفوظة وحالة القراءة في واجهة عربية داكنة](screenshots/bookmark-menu-ar.png)

![تأكيد تحديد كل محفوظات القراءة لاحقًا كمقروءة](screenshots/read-later-confirm-en.png)

## حدود الإصدار

«جميع المحفوظات» تعني ما تعرفه الإضافة، لا كل ما في حساب X. لإظهار محفوظات الهاتف، افتح الحساب نفسه على الكمبيوتر، حدّث صفحة المحفوظات ومرّر لتحميل المزيد. لا توجد مزامنة تلقائية أو مشاركة للمجموعات والوسوم بين الأجهزة في الإصدار 3.3.1. الصور تجريبية. الاختبارات أجريت على صفحات X تجريبية في Chrome؛ لم يُختبر أحدث X بعد تسجيل الدخول.

</div>

## English quick start

1. Use **Google Chrome 140+**. Extract the extension ZIP to a permanent folder.
2. Open `chrome://extensions`, enable **Developer mode**, and select **Load unpacked**. Choose the folder with `manifest.json` inside it.
3. Refresh the signed-in X tab. Open **History → Bookmarks** or the X Bookmarks page and choose **Collections**.
4. Updating from **3.3.0**? Copy the new files into the same installed folder, keep the same Chrome profile, click **Reload**, verify **3.3.1**, and refresh X. Do not uninstall or move the installed folder.

Use the card gear for reading status, tags and archive. In Read Later, Mark all as read covers the full local unread list after confirmation. The bottom Settings button controls the extension’s language. The extension folder is next to this guide in the extracted ZIP. [Open the full illustrated guide](guide.html#english).
