# FoodRescue Google Sheets & Apps Script Deployment

Use [Code.gs](Code.gs) as your single unified Apps Script file in **FoodRescue_Database → Extensions → Apps Script**.

1. Replace your Apps Script `Code.gs` with [Code.gs](Code.gs) and save (`Ctrl + S`).
2. Run **`setup()`** once if you need to initialize or validate all 7 tabs (`Users`, `Admins`, `FoodListings`, `PickupRequests`, `Collections`, `ActivityLogs`, `SystemSettings`).
3. Run **`syncExistingAdminToAdmins()`** once to register your existing Admin from `Users` into `Admins` (`Admin_ID, User_ID, Email, Admin_Name, Admin_Status, Created_At, Last_Login`).
4. Run **`setupOrResetAdminPassword()`** once to generate & store `<salt>:<hash>` in `Users.Password_Hash` and email the password to `pandaat2729@gmail.com`.
5. *(Recommended for async email notifications)* Run **`setupEmailQueueTrigger()`** once in the Apps Script editor and authorize time-driven trigger permissions so queued notifications drain asynchronously without blocking dashboard API responses.
6. Click **Deploy → Manage deployments → Edit (pencil icon) → Version: New version → Deploy** so your `/exec` URL serves the updated script.
