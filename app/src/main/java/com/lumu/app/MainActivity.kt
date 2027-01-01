package com.lumu.app

import android.Manifest
import android.app.Activity
import android.app.DownloadManager
import android.content.Context
import android.os.Environment
import android.widget.Toast
import androidx.core.content.FileProvider
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.content.pm.ActivityInfo
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.ProgressBar
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewAssetLoader
import java.io.File
import java.io.FileInputStream
import java.net.HttpURLConnection
import java.net.URL

/**
 * Lumu — l'application web est EMBARQUÉE dans l'APK (dossier assets) :
 * plus d'adresse à saisir, démarrage instantané et même sans connexion.
 * Seules les données (Supabase) et les médias passent par Internet.
 */
class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var barre: ProgressBar

    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var fileParams: WebChromeClient.FileChooserParams? = null
    private var permissionWeb: PermissionRequest? = null
    private var geoOrigine: String? = null
    private var geoCallback: GeolocationPermissions.Callback? = null

    private val assetLoader by lazy {
        WebViewAssetLoader.Builder()
            .addPathHandler("/recu/", WebViewAssetLoader.InternalStoragePathHandler(this, File(cacheDir, "recu").apply { mkdirs() }))
            .addPathHandler("/conv/", WebViewAssetLoader.InternalStoragePathHandler(this, File(cacheDir, "conv").apply { mkdirs() }))
            .addPathHandler("/", MajWeb.Gestionnaire(this))
            .build()
    }

    /** Exposé à la page : adresse publique du site pour les liens de partage. */
    inner class PontNatif {
        @JavascriptInterface fun site(): String = BuildConfig.SITE_URL
        @JavascriptInterface fun essai(oui: Boolean) {
            try { MajWeb.reglerEssai(applicationContext, oui); MajWeb.verifier(applicationContext) { v -> runOnUiThread { try { webView.evaluateJavascript("window.__lumuMajWeb&&window.__lumuMajWeb($v)", null) } catch (e: Exception) {} } } } catch (e: Exception) {}
        }
        // Adhan : la page envoie les prochaines heures de prière ; l'application sonne même fermée
        @JavascriptInterface fun programmerAdhan(json: String?) { try { Adhan.programmer(applicationContext, json ?: "[]") } catch (e: Exception) {} }
        // Widget de l'écran d'accueil : heures des prières, ville, date hégirienne
        /** Lumu Radio : état de la radio pour son widget (sans effet dans les autres applications) */
        @JavascriptInterface fun widgetRadio(json: String?) { radioWidget("com.lumu.radio.WIDGET_ETAT", json ?: "{}") }
        /** Mosquées suivies : rappels de leurs annonces (cours, directs) */
        @JavascriptInterface fun programmerMosquees(json: String?) { try { Mosquees.programmer(applicationContext, json ?: "{}") } catch (e: Exception) {} }
        /** Lumu Radio : la radio peut-elle tourner écran éteint sans être coupée par l'économiseur de batterie ? */
        @JavascriptInterface fun batterieLibre(): Boolean = try {
            (getSystemService(Context.POWER_SERVICE) as android.os.PowerManager).isIgnoringBatteryOptimizations(packageName)
        } catch (e: Exception) { true }
        @JavascriptInterface fun demanderBatterie() {
            runOnUiThread {
                try { startActivity(Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, android.net.Uri.parse("package:$packageName"))) }
                catch (e: Exception) { try { startActivity(Intent(android.provider.Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) } catch (x: Exception) {} }
            }
        }
        @JavascriptInterface fun widget(json: String?) { try { LumuWidget.enregistrer(applicationContext, json ?: "{}") } catch (e: Exception) {} }
        /** Plein écran sans changer l'orientation (lecture du Coran) : barres du téléphone cachées, un glissement les fait réapparaître */
        @JavascriptInterface fun immersif(actif: Boolean) {
            runOnUiThread {
                try {
                    val c = WindowCompat.getInsetsController(window, window.decorView)
                    if (actif) { c.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE; c.hide(WindowInsetsCompat.Type.systemBars()) }
                    else c.show(WindowInsetsCompat.Type.systemBars())
                } catch (e: Exception) {}
            }
        }
        /** Garde l'écran allumé pendant la lecture du Coran ou d'un livre */
        @JavascriptInterface fun garderEcran(oui: Boolean) {
            runOnUiThread { try { if (oui) window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) } catch (e: Exception) {} }
        }
        /** Luminosité de l'écran pour Lumu seulement (0.01 à 1 ; -1 = réglage du téléphone) */
        @JavascriptInterface fun luminosite(v: Float) {
            runOnUiThread { try { val lp = window.attributes; lp.screenBrightness = if (v < 0f) -1f else v.coerceIn(0.01f, 1f); window.attributes = lp } catch (e: Exception) {} }
        }
        @JavascriptInterface fun luminositeActuelle(): Float {
            return try { val b = window.attributes.screenBrightness; if (b >= 0f) b else android.provider.Settings.System.getInt(contentResolver, android.provider.Settings.System.SCREEN_BRIGHTNESS) / 255f } catch (e: Exception) { 0.5f }
        }
        /** Volume média du téléphone en pourcentage */
        @JavascriptInterface fun volume(): Int {
            return try { val am = getSystemService(Context.AUDIO_SERVICE) as android.media.AudioManager; val m = am.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC); am.getStreamVolume(android.media.AudioManager.STREAM_MUSIC) * 100 / m } catch (e: Exception) { 50 }
        }
        @JavascriptInterface fun regleVolume(pct: Int) {
            try { val am = getSystemService(Context.AUDIO_SERVICE) as android.media.AudioManager; val m = am.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC); am.setStreamVolume(android.media.AudioManager.STREAM_MUSIC, Math.round(pct.coerceIn(0, 100) * m / 100f), 0) } catch (e: Exception) {}
        }
        @JavascriptInterface fun programmerAzkar(json: String?) { try { Azkar.programmer(applicationContext, json ?: "[]") } catch (e: Exception) {} }
        /** Jeton Firebase de ce téléphone (vide tant que Firebase n'est pas configuré) */
        @JavascriptInterface fun notifNouveautes(oui: Boolean) { try { Nouveautes.regler(applicationContext, oui) } catch (e: Exception) {} }
        @JavascriptInterface fun notifNouveautesActif(): Boolean = try { Nouveautes.actif(applicationContext) } catch (e: Exception) { true }
        @JavascriptInterface fun fcmJeton(): String = getSharedPreferences("lumu_azkar", Context.MODE_PRIVATE).getString("fcm", "") ?: ""
        @JavascriptInterface fun azkarEtat(): String = try { azkarEtat(applicationContext) } catch (e: Exception) { "{}" }
        /** Envoie tout de suite une notification d'essai */
        @JavascriptInterface fun azkarTest() {
            try { sendBroadcast(Intent(applicationContext, AzkarAlarme::class.java).putExtra("l", "matin").putExtra("titre", "🔔 Essai : rappel des adhkâr").putExtra("texte", "Les rappels arriveront ainsi chaque jour, même application fermée.")) } catch (e: Exception) {}
        }
        @JavascriptInterface fun notifActives(): Boolean = try { androidx.core.app.NotificationManagerCompat.from(applicationContext).areNotificationsEnabled() } catch (e: Exception) { true }
        @JavascriptInterface fun ouvrirReglagesNotif() {
            runOnUiThread { try { startActivity(Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (e: Exception) { try { startActivity(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))) } catch (e2: Exception) {} } }
        }
        /** Batterie : Lumu peut-il se réveiller librement (sinon certains téléphones bloquent les rappels) */
        @JavascriptInterface fun batterieLibre(): Boolean = try { if (android.os.Build.VERSION.SDK_INT >= 23) (getSystemService(Context.POWER_SERVICE) as android.os.PowerManager).isIgnoringBatteryOptimizations(packageName) else true } catch (e: Exception) { true }
        @JavascriptInterface fun demanderBatterie() {
            runOnUiThread {
                try { startActivity(Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName"))) }
                catch (e: Exception) { try { startActivity(Intent(android.provider.Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) } catch (e2: Exception) {} }
            }
        }
        @JavascriptInterface fun lieuAzkar(lat: Double, lng: Double) { try { Azkar.lieu(applicationContext, lat, lng) } catch (e: Exception) {} }
        // Voix de l'adhan : fichier audio (https) téléchargé une fois sur le téléphone ; vide = son du téléphone
        @JavascriptInterface fun adhanVoix(url: String?) {
            val f = Adhan.fichier(applicationContext)
            if (url.isNullOrEmpty() || !url.startsWith("https://")) { f.delete(); return }
            Thread {
                try {
                    val c = URL(url).openConnection() as HttpURLConnection
                    c.connectTimeout = 15000; c.readTimeout = 30000
                    val tmp = File(applicationContext.filesDir, "adhan.tmp")
                    c.inputStream.use { i -> tmp.outputStream().use { o -> i.copyTo(o) } }
                    if (tmp.length() > 10000) tmp.renameTo(f) else tmp.delete()
                } catch (e: Exception) {}
            }.start()
        }
        // Essai immédiat de l'adhan
        @JavascriptInterface fun essaiAdhan() { try { val s = Intent(applicationContext, AdhanService::class.java).putExtra("nom", "Essai"); if (android.os.Build.VERSION.SDK_INT >= 26) startForegroundService(s) else startService(s) } catch (e: Exception) {} }
        // Ouvre l'écran système « Diffuser » (Smart View / Cast) pour afficher le téléphone sur la télévision
        @JavascriptInterface fun diffuserEcran() {
            runOnUiThread {
                val essais = listOf(Intent("android.settings.CAST_SETTINGS"), Intent("android.settings.WIFI_DISPLAY_SETTINGS"), Intent(android.provider.Settings.ACTION_WIRELESS_SETTINGS))
                for (i in essais) { try { startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return@runOnUiThread } catch (e: Exception) {} }
                Toast.makeText(this@MainActivity, "Diffusion non disponible sur ce téléphone.", Toast.LENGTH_LONG).show()
            }
        }
        // Plein écran façon lecteur vidéo (directs de La Mecque / Médine) : paysage + barres système cachées
        @JavascriptInterface fun pleinEcran(actif: Boolean) {
            runOnUiThread {
                val c = WindowCompat.getInsetsController(window, window.decorView)
                if (actif) {
                    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                    c.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    c.hide(WindowInsetsCompat.Type.systemBars())
                } else {
                    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                    c.show(WindowInsetsCompat.Type.systemBars())
                }
            }
        }

        /** Fichiers reçus via « Partager » (JSON : [{n,t}]) ; vidé après lecture. */
        @JavascriptInterface fun recus(): String { val r = recusJson; recusJson = ""; return r }

        /** Ouvre le menu de partage du téléphone (WhatsApp, Facebook, SMS…). */
        @JavascriptInterface fun partager(titre: String?, texte: String?) {
            runOnUiThread {
                try {
                    val i = Intent(Intent.ACTION_SEND).apply {
                        type = "text/plain"
                        putExtra(Intent.EXTRA_SUBJECT, titre ?: "Lumu")
                        putExtra(Intent.EXTRA_TEXT, texte ?: "")
                    }
                    startActivity(Intent.createChooser(i, titre ?: "Partager"))
                } catch (e: Exception) { }
            }
        }

        /** Enregistre l'audio dans Musique/Lumu du téléphone (notification de téléchargement). */
        @JavascriptInterface fun enregistrerAudio(url: String?, nom: String?) {
            runOnUiThread {
                try {
                    if (url.isNullOrEmpty() || !url.startsWith("https://")) return@runOnUiThread
                    val n = (nom ?: "audio.mp3").replace(Regex("[\\\\/:*?\"<>|]"), " ")
                    if (android.os.Build.VERSION.SDK_INT < 29 &&
                        ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                        demandeStockage.launch(Manifest.permission.WRITE_EXTERNAL_STORAGE)
                        Toast.makeText(this@MainActivity, "Autorisez le stockage, puis touchez à nouveau.", Toast.LENGTH_LONG).show()
                        return@runOnUiThread
                    }
                    val dm = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
                    dm.enqueue(
                        DownloadManager.Request(Uri.parse(url)).setTitle(n).setDescription("Lumu")
                            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                            .setDestinationInExternalPublicDir(Environment.DIRECTORY_MUSIC, "Lumu/$n")
                    )
                    Toast.makeText(this@MainActivity, "Téléchargement dans Musique › Lumu", Toast.LENGTH_LONG).show()
                } catch (e: Exception) {
                    Toast.makeText(this@MainActivity, "Enregistrement impossible.", Toast.LENGTH_LONG).show()
                }
            }
        }

        /** Envoie le fichier audio lui-même (WhatsApp, Bluetooth, Telegram…). */
        @JavascriptInterface fun partagerImage(b64: String?, nom: String?, titre: String?) {
            if (b64.isNullOrEmpty()) return
            try {
                val dossier = File(cacheDir, "partage"); dossier.mkdirs()
                dossier.listFiles()?.forEach { it.delete() }
                val n = (nom ?: "lumu.png").replace(Regex("[\\\\/:*?\"<>|]"), " ")
                val f = File(dossier, n)
                f.writeBytes(android.util.Base64.decode(b64, android.util.Base64.DEFAULT))
                val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.fp", f)
                runOnUiThread {
                    val i = Intent(Intent.ACTION_SEND).apply {
                        type = "image/png"
                        putExtra(Intent.EXTRA_STREAM, uri)
                        putExtra(Intent.EXTRA_SUBJECT, (titre ?: "").lineSequence().firstOrNull() ?: "")
                        if (!titre.isNullOrBlank()) putExtra(Intent.EXTRA_TEXT, titre)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    startActivity(Intent.createChooser(i, "Partager"))
                }
            } catch (e: Exception) {}
        }
        /** Partage le fichier d'installation de l'application elle-même (WhatsApp, Bluetooth…) : l'ami l'installe sans Internet */
        @JavascriptInterface fun partagerApk(texte: String?) {
            runOnUiThread { Toast.makeText(this@MainActivity, "Préparation du fichier d'installation…", Toast.LENGTH_SHORT).show() }
            Thread {
                try {
                    val dossier = File(cacheDir, "partage"); dossier.mkdirs()
                    dossier.listFiles()?.forEach { it.delete() }
                    val nom = getString(R.string.app_name).replace(Regex("[^A-Za-z0-9]+"), "-").trim('-')
                    val f = File(dossier, "$nom.apk")
                    File(applicationInfo.sourceDir).inputStream().use { i -> f.outputStream().use { o -> i.copyTo(o) } }
                    val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.fp", f)
                    runOnUiThread {
                        val i = Intent(Intent.ACTION_SEND).apply {
                            type = "application/vnd.android.package-archive"
                            putExtra(Intent.EXTRA_STREAM, uri)
                            putExtra(Intent.EXTRA_SUBJECT, getString(R.string.app_name))
                            if (!texte.isNullOrEmpty()) putExtra(Intent.EXTRA_TEXT, texte)
                            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        }
                        startActivity(Intent.createChooser(i, "Partager " + getString(R.string.app_name)))
                    }
                } catch (e: Exception) { runOnUiThread { Toast.makeText(this@MainActivity, "Partage impossible.", Toast.LENGTH_LONG).show() } }
            }.start()
        }
        @JavascriptInterface fun partagerFichier(url: String?, nom: String?, mime: String?, titre: String?) {
            if (url.isNullOrEmpty() || !url.startsWith("https://")) return
            runOnUiThread { Toast.makeText(this@MainActivity, "Préparation de l'audio…", Toast.LENGTH_SHORT).show() }
            Thread {
                try {
                    val dossier = File(cacheDir, "partage"); dossier.mkdirs()
                    dossier.listFiles()?.forEach { it.delete() }
                    val n = (nom ?: "audio.mp3").replace(Regex("[\\\\/:*?\"<>|]"), " ")
                    val f = File(dossier, n)
                    val c = URL(url).openConnection() as HttpURLConnection
                    c.connectTimeout = 15000; c.readTimeout = 30000
                    if (c.responseCode !in 200..299) throw Exception("http")
                    c.inputStream.use { i -> f.outputStream().use { o -> i.copyTo(o) } }
                    val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.fp", f)
                    runOnUiThread {
                        val i = Intent(Intent.ACTION_SEND).apply {
                            type = mime ?: "audio/*"
                            putExtra(Intent.EXTRA_STREAM, uri)
                            putExtra(Intent.EXTRA_SUBJECT, titre ?: "")
                            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        }
                        startActivity(Intent.createChooser(i, titre ?: "Envoyer"))
                    }
                } catch (e: Exception) {
                    runOnUiThread { Toast.makeText(this@MainActivity, "Envoi impossible. Vérifiez la connexion.", Toast.LENGTH_LONG).show() }
                }
            }.start()
        }

        /** Partage sans internet : les fichiers déjà sur le téléphone sont recopiés par morceaux, puis envoyés ensemble
            (Quick Share / Partage à proximité, Bluetooth, Xender…). */
        @JavascriptInterface fun partagerDebut() {
            try { val d = File(cacheDir, "envoi"); d.mkdirs(); d.listFiles()?.forEach { it.delete() } } catch (e: Exception) {}
        }
        @JavascriptInterface fun partagerMorceau(nom: String?, b64: String?): Boolean {
            if (nom.isNullOrEmpty() || b64 == null) return false
            return try {
                val n = nom.replace(Regex("[\\\\/:*?\"<>|]"), " ").take(150)
                val f = File(File(cacheDir, "envoi").apply { mkdirs() }, n)
                java.io.FileOutputStream(f, true).use { it.write(android.util.Base64.decode(b64, android.util.Base64.DEFAULT)) }
                true
            } catch (e: Exception) { false }
        }
        @JavascriptInterface fun partagerEnvoyer(titre: String?) {
            runOnUiThread {
                try {
                    val fichiers = File(cacheDir, "envoi").listFiles()?.filter { it.length() > 0 }?.sortedBy { it.name } ?: emptyList()
                    if (fichiers.isEmpty()) return@runOnUiThread
                    val uris = ArrayList(fichiers.map { FileProvider.getUriForFile(this@MainActivity, "$packageName.fp", it) })
                    val i = if (uris.size == 1) Intent(Intent.ACTION_SEND).apply { type = "audio/mpeg"; putExtra(Intent.EXTRA_STREAM, uris[0]) }
                            else Intent(Intent.ACTION_SEND_MULTIPLE).apply { type = "*/*"; putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris) }
                    i.putExtra(Intent.EXTRA_SUBJECT, titre ?: "Lumu")
                    i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    startActivity(Intent.createChooser(i, titre ?: "Partager sans internet"))
                } catch (e: Exception) { Toast.makeText(this@MainActivity, "Partage impossible.", Toast.LENGTH_LONG).show() }
            }
        }

        /** Lecteur natif : utilisé quand le navigateur ne lit pas le fichier. */
        @JavascriptInterface fun natifLire(url: String, id: String, debut: Double) {
            // "hors:<id>" = copie hors-ligne stockée sur le téléphone
            val source = if (url.startsWith("hors:")) Uri.fromFile(horsFichier(url.removePrefix("hors:"))).toString() else url
            runOnUiThread { natif.lire(source, id, debut) }
        }
        /** Copies hors-ligne sur le téléphone (lues par le lecteur natif). */
        @JavascriptInterface fun horsExiste(id: String): Boolean { val f = horsFichier(id); return f.exists() && f.length() > 0 }
        @JavascriptInterface fun horsDebut(id: String) { val f = File(horsFichier(id).path + ".part"); f.delete(); f.createNewFile() }
        @JavascriptInterface fun horsAjouter(id: String, b64: String) {
            val f = File(horsFichier(id).path + ".part")
            java.io.FileOutputStream(f, true).use { it.write(android.util.Base64.decode(b64, android.util.Base64.DEFAULT)) }
        }
        @JavascriptInterface fun horsFin(id: String) {
            val p = File(horsFichier(id).path + ".part"); val f = horsFichier(id)
            f.delete(); p.renameTo(f)
        }
        @JavascriptInterface fun natifPlay() { runOnUiThread { natif.play() } }
        @JavascriptInterface fun natifPause() { runOnUiThread { natif.pause() } }
        @JavascriptInterface fun natifAller(sec: Double) { runOnUiThread { natif.aller(sec) } }
        @JavascriptInterface fun natifVitesse(v: Double) { runOnUiThread { natif.vitesse(v) } }
        @JavascriptInterface fun natifStop() { runOnUiThread { natif.arreter() } }

        /** Lecture de tout format : télécharge l'audio, le convertit en M4A puis renvoie le chemin à la page. */
        @JavascriptInterface fun convertir(source: String, id: String) {
            Thread {
                val dossier = File(cacheDir, "conv").apply { mkdirs() }
                val src = File(dossier, "$id.src"); val dest = File(dossier, "$id.m4a")
                var ok = false; var erreur = "Lecture impossible : format non pris en charge."
                try {
                    java.net.URL(source).openStream().use { ins -> src.outputStream().use { o -> ins.copyTo(o, 65536) } }
                    ok = Convertisseur.versM4a(this@MainActivity, Uri.fromFile(src), dest) && dest.length() > 0
                } catch (e: Exception) { erreur = "Téléchargement impossible." }
                finally { src.delete() }
                runOnUiThread {
                    val js = if (ok) "window.__lumuConverti&&window.__lumuConverti('$id','/conv/$id.m4a',null)"
                             else "window.__lumuConverti&&window.__lumuConverti('$id',null,'$erreur')"
                    webView.evaluateJavascript(js, null)
                }
            }.start()
        }

        /** Appelé par la page pendant un envoi de fichiers : l'application reste active écran éteint. */
        /** Barre de progression des téléchargements / envois (notification simple, pas un lecteur) */
        @JavascriptInterface fun transfert(actif: Boolean, texte: String?, pct: Int) {
            try {
                if (actif) ContextCompat.startForegroundService(this@MainActivity, Intent(this@MainActivity, TransfertService::class.java).putExtra("texte", texte ?: "").putExtra("pct", pct))
                else stopService(Intent(this@MainActivity, TransfertService::class.java))
            } catch (e: Exception) { }
        }
        @JavascriptInterface fun envoi(actif: Boolean, texte: String?) {
            envoiEnCours = actif
            try {
                if (actif) {
                    val i = Intent(this@MainActivity, LectureService::class.java)
                        .putExtra("titre", if (texte.isNullOrEmpty()) "Envoi en cours" else texte)
                        .putExtra("artiste", "Lumu").putExtra("jouant", true)
                    ContextCompat.startForegroundService(this@MainActivity, i)
                } else if (!lectureEnCours) {
                    stopService(Intent(this@MainActivity, LectureService::class.java))
                }
            } catch (e: Exception) { }
        }

        /** Appelé par la page quand le titre ou l'état de lecture change (notification en haut de l'écran). */
        @JavascriptInterface fun media(titre: String?, artiste: String?, jouant: Boolean) {
            lectureEnCours = jouant && !titre.isNullOrEmpty()
            try {
                if (titre.isNullOrEmpty()) {
                    stopService(Intent(this@MainActivity, LectureService::class.java))
                } else {
                    val i = Intent(this@MainActivity, LectureService::class.java)
                        .putExtra("titre", titre).putExtra("artiste", artiste ?: "").putExtra("jouant", jouant)
                    if (jouant) ContextCompat.startForegroundService(this@MainActivity, i)
                    else startService(i)
                }
            } catch (e: Exception) { }
        }
    }

    private var lectureEnCours = false
    private val natif by lazy { NatifLecteur(this) }

    private fun horsFichier(id: String): File {
        val dossier = File(filesDir, "hors").apply { mkdirs() }
        return File(dossier, id.replace(Regex("[^A-Za-z0-9_-]"), "_"))
    }

    /** Envoie du code JavaScript à la page (fil principal). */
    /** Message au widget de Lumu Radio (la classe n'existe que dans Lumu Radio ; ailleurs, rien ne se passe) */
    fun radioWidget(action: String, json: String?) {
        if (BuildConfig.FLAVOR != "radio") return
        try { sendBroadcast(Intent(action).setClassName(packageName, "com.lumu.app.RadioWidget").apply { if (json != null) putExtra("d", json) }) } catch (e: Exception) {}
    }
    fun envoyerJs(js: String) { runOnUiThread { webView.evaluateJavascript(js, null) } }
    @Volatile private var envoiEnCours = false
    @Volatile private var recusJson = ""

    // ------------------------------------------------------------------ réception du partage (Partager › Lumu)

    private fun recevoirPartage(i: Intent?) {
        if (i == null) return
        val a = i.action
        if (a != Intent.ACTION_SEND && a != Intent.ACTION_SEND_MULTIPLE && a != Intent.ACTION_VIEW) return
        val uris = mutableListOf<Uri>()
        if (a == Intent.ACTION_VIEW) { val d = i.data ?: return; if (d.scheme != "content" && d.scheme != "file") return; uris += d }
        @Suppress("DEPRECATION")
        if (a == Intent.ACTION_SEND) (i.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))?.let { uris += it }
        else i.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)?.let { uris += it }
        i.clipData?.let { cd -> for (k in 0 until cd.itemCount) cd.getItemAt(k).uri?.let { if (it !in uris) uris += it } }
        i.action = null
        if (uris.isEmpty()) return
        Toast.makeText(this, "Préparation des fichiers…", Toast.LENGTH_SHORT).show()
        Thread {
            val dossier = File(cacheDir, "recu"); dossier.mkdirs()
            dossier.listFiles()?.forEach { it.delete() }
            val arr = org.json.JSONArray()
            uris.forEachIndexed { k, u ->
                runOnUiThread { webView.evaluateJavascript("window.__lumuPrep&&window.__lumuPrep(${k + 1},${uris.size})", null) }
                try {
                    var nom = ""
                    try {
                        contentResolver.query(u, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                            if (c.moveToFirst()) nom = c.getString(0).orEmpty()
                        }
                    } catch (e: Exception) { }
                    var mime = contentResolver.getType(u) ?: ""
                    if (nom.isEmpty()) nom = (u.lastPathSegment ?: "partage").substringAfterLast('/')
                    val brut = nom
                    val extBrute = brut.substringAfterLast('.', "")
                    var ext = if (Regex("[A-Za-z0-9]{1,5}").matches(extBrute)) extBrute.lowercase()
                              else android.webkit.MimeTypeMap.getSingleton().getExtensionFromMimeType(mime) ?: "bin"
                    var titre = brut.replace(Regex("^(?i)amr\\."), "")
                    titre = titre.replace(Regex("\\.(amr|awb|mp3|m4a|aac|ogg|oga|opus|wav|wma|flac|mp4|3gp|mkv|webm|mov|pdf|jpe?g|png)$", RegexOption.IGNORE_CASE), "").ifBlank { "Audio" }
                    val sur = "${k}_" + titre.replace(Regex("[^A-Za-z0-9._-]"), "_").take(60)
                    var f = File(dossier, "$sur.$ext")
                    contentResolver.openInputStream(u)?.use { ins -> f.outputStream().use { o -> ins.copyTo(o, 65536) } }
                    if (f.length() <= 0) return@forEachIndexed
                    // Envoi tel quel, sans conversion (comme WhatsApp) : on garde le fichier d'origine
                    if (mime.isEmpty() || mime == "application/octet-stream") {
                        mime = android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: when (ext) { "amr" -> "audio/amr"; "awb" -> "audio/amr-wb"; else -> "application/octet-stream" }
                    }
                    arr.put(org.json.JSONObject().put("n", f.name).put("t", mime).put("nom", "$titre.$ext"))
                } catch (e: Exception) { }
            }
            recusJson = if (arr.length() > 0) arr.toString() else ""
            runOnUiThread {
                if (arr.length() == 0) Toast.makeText(this, "Fichiers illisibles.", Toast.LENGTH_LONG).show()
                else webView.evaluateJavascript("window.__lumuRecu&&window.__lumuRecu()", null)
            }
        }.start()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        ouvrirAzkar(intent)
        ouvrirRoute(intent)
        recevoirPartage(intent)
    }
    /** Notification « nouveautés » : ouvre directement la page des nouvelles publications */
    private fun ouvrirRoute(intent: Intent?) {
        val r = intent?.getStringExtra("route")?.takeIf { (it == "nouveautes" || it == "agenda" || it == "direct-studio") } ?: return
        intent.removeExtra("route")
        try { webView.evaluateJavascript("window.router&&router('$r')", null) } catch (e: Exception) {}
    }
    private fun ouvrirAzkar(intent: Intent?) {
        val az = intent?.getStringExtra("azkar")?.takeIf { it == "matin" || it == "soir" || it == "coucher" } ?: return
        intent.removeExtra("azkar")
        try { webView.evaluateJavascript("window.router&&router('azkar',{liste:'$az'})", null) } catch (e: Exception) {}
    }
    private val demandeStockage =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { }
    private val demandeNotif =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    // ------------------------------------------------------------------ sélection de fichiers

    private val choixLumu =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
            if (r.resultCode == Activity.RESULT_OK) {
                fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(r.resultCode, r.data))
                fileCallback = null
            } else if (r.data?.getBooleanExtra("systeme", false) == true && fileParams != null) {
                lancerSelecteurSysteme(fileParams!!)
            } else {
                fileCallback?.onReceiveValue(null); fileCallback = null
            }
        }

    private val choixSysteme =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
            // Plusieurs fichiers choisis : ils arrivent dans clipData (parseResult n'en garde qu'un).
            val clip = r.data?.clipData
            val uris = if (r.resultCode != Activity.RESULT_OK) null
                else if (clip != null && clip.itemCount > 0) Array(clip.itemCount) { clip.getItemAt(it).uri }
                else WebChromeClient.FileChooserParams.parseResult(r.resultCode, r.data)
            fileCallback?.onReceiveValue(uris)
            fileCallback = null
        }

    private val demandeMicro =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
            permissionWeb?.let { if (ok) it.grant(it.resources) else it.deny() }
            permissionWeb = null
        }

    private val demandePosition =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
            geoCallback?.invoke(geoOrigine, ok, false)
            geoCallback = null; geoOrigine = null
        }

    private fun lancerSelecteurSysteme(params: WebChromeClient.FileChooserParams) {
        val mimes = params.acceptTypes.flatMap { it.split(",") }
            .map { it.trim() }.filter { it.contains("/") }.distinct()
        val type = if (mimes.size == 1) mimes[0] else "*/*"
        val multiple = params.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE

        val getContent = Intent(Intent.ACTION_GET_CONTENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            this.type = type
            if (mimes.size > 1) putExtra(Intent.EXTRA_MIME_TYPES, mimes.toTypedArray())
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple)
        }
        val initiaux = mutableListOf<Intent>()
        listOf(
            "com.google.android.apps.nbu.files", "com.google.android.documentsui", "com.android.documentsui",
            "com.transsion.filemanager", "com.coloros.filemanager", "com.oppo.filemanager",
            "com.mi.android.globalFileexplorer", "com.sec.android.app.myfiles"
        ).forEach { pkg -> intentPour(pkg, getContent)?.let { initiaux += it } }

        val openDoc = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            this.type = type
            if (mimes.size > 1) putExtra(Intent.EXTRA_MIME_TYPES, mimes.toTypedArray())
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple)
        }
        // Ouvre directement les fichiers du téléphone (sans passer par la liste d'applications,
        // où un convertisseur ou une autre appli pouvait s'interposer).
        if (openDoc.resolveActivity(packageManager) != null) {
            try { choixSysteme.launch(openDoc); return } catch (e: Exception) { }
        }

        val chooser = Intent.createChooser(getContent, "Choisir un fichier").apply {
            putExtra(Intent.EXTRA_INITIAL_INTENTS, initiaux.toTypedArray())
        }
        try { choixSysteme.launch(chooser) }
        catch (e: Exception) { fileCallback?.onReceiveValue(null); fileCallback = null }
    }

    private fun intentPour(pkg: String, base: Intent): Intent? {
        val copie = Intent(base).setPackage(pkg)
        val info = packageManager.queryIntentActivities(copie, 0).firstOrNull() ?: return null
        return Intent(copie).setComponent(ComponentName(info.activityInfo.packageName, info.activityInfo.name))
    }

    // ------------------------------------------------------------------ cache des scripts CDN (démarrage hors ligne)

    /** Les bibliothèques JS (supabase-js…) sont téléchargées une fois puis servies depuis le téléphone. */
    private fun cdn(req: WebResourceRequest): WebResourceResponse? {
        val u = req.url
        if (req.method != "GET" || u.host != "cdn.jsdelivr.net") return null
        val f = File(cacheDir, "cdn_" + Integer.toHexString(u.toString().hashCode()))
        if (!f.exists() || f.length() == 0L) {
            try {
                val c = URL(u.toString()).openConnection() as HttpURLConnection
                c.connectTimeout = 10000; c.readTimeout = 20000; c.instanceFollowRedirects = true
                if (c.responseCode !in 200..299) return null
                val tmp = File(cacheDir, f.name + ".tmp")
                c.inputStream.use { i -> tmp.outputStream().use { o -> i.copyTo(o) } }
                tmp.renameTo(f)
            } catch (e: Exception) { return null }
        }
        val p = u.path.orEmpty()
        val mime = when {
            p.endsWith(".wasm") -> "application/wasm"
            p.endsWith(".json") -> "application/json"
            p.endsWith(".css") -> "text/css"
            else -> "application/javascript"
        }
        return WebResourceResponse(
            mime, "utf-8", 200, "OK",
            mapOf("Access-Control-Allow-Origin" to "*", "Cache-Control" to "max-age=31536000"),
            FileInputStream(f)
        )
    }

    // ------------------------------------------------------------------ cycle de vie

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        /* Android 15+ : l'écran va jusqu'aux bords ; on garde la page sous la barre d'état, au-dessus de la barre de navigation et du clavier */
        findViewById<android.view.View>(android.R.id.content).setBackgroundColor(android.graphics.Color.parseColor("#0F8A5F")) // même vert que les anciennes barres du téléphone
        androidx.core.view.ViewCompat.setOnApplyWindowInsetsListener(findViewById(android.R.id.content)) { v, insets ->
            val t = androidx.core.view.WindowInsetsCompat.Type.systemBars() or androidx.core.view.WindowInsetsCompat.Type.displayCutout()
            val b = insets.getInsets(t)
            val ime = insets.getInsets(androidx.core.view.WindowInsetsCompat.Type.ime())
            v.setPadding(b.left, b.top, b.right, maxOf(b.bottom, ime.bottom))
            androidx.core.view.WindowInsetsCompat.CONSUMED
        }
        instance = this
        LumuFcm.recupererJeton(applicationContext)
        radioWidget("com.lumu.radio.WIDGET_MAJ", null)
        if (BuildConfig.FLAVOR != "radio") try { Nouveautes.planifier(applicationContext) } catch (e: Exception) {}
        if (android.os.Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) demandeNotif.launch(Manifest.permission.POST_NOTIFICATIONS)
        webView = findViewById(R.id.webView)
        barre = findViewById(R.id.chargement)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowContentAccess = true
            allowFileAccess = false
            mediaPlaybackRequiresUserGesture = false
            cacheMode = WebSettings.LOAD_DEFAULT
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportZoom(false)
        }
        webView.addJavascriptInterface(PontNatif(), "LumuNative")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse? =
                assetLoader.shouldInterceptRequest(r.url) ?: cdn(r)

            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
                val u = r.url
                if (u.host == "appassets.androidplatform.net" || u.scheme == "blob") return false
                // WhatsApp, YouTube, liens externes : ouvrir hors de l'app
                return try { startActivity(Intent(Intent.ACTION_VIEW, u)); true } catch (e: Exception) { false }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {

            override fun onProgressChanged(v: WebView, p: Int) {
                barre.progress = p
                barre.visibility = if (p in 1..99) View.VISIBLE else View.GONE
            }

            override fun onShowFileChooser(
                view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams
            ): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                fileParams = params

                // Ouvre directement le sélecteur de fichiers du téléphone (plus l'écran « Choisir mes fichiers »).
                lancerSelecteurSysteme(params)
                return true
            }

            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread {
                    if (!request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) { request.deny(); return@runOnUiThread }
                    if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                        request.grant(request.resources)
                    } else { permissionWeb = request; demandeMicro.launch(Manifest.permission.RECORD_AUDIO) }
                }
            }

            override fun onGeolocationPermissionsShowPrompt(origin: String, cb: GeolocationPermissions.Callback) {
                if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
                    cb.invoke(origin, true, false)
                } else { geoOrigine = origin; geoCallback = cb; demandePosition.launch(Manifest.permission.ACCESS_COARSE_LOCATION) }
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack() else { isEnabled = false; onBackPressedDispatcher.onBackPressed() }
            }
        })

        if (savedInstanceState != null) webView.restoreState(savedInstanceState)
        else {
            // Ouvert depuis une notification des adhkâr : la page s'ouvre directement sur la bonne liste
            val az = intent?.getStringExtra("azkar")?.takeIf { it == "matin" || it == "soir" || it == "coucher" }
            val rt = intent?.getStringExtra("route")?.takeIf { (it == "nouveautes" || it == "agenda" || it == "direct-studio") }
            webView.loadUrl(if (az != null) "$DEPART#r=azkar&l=$az" else if (rt != null) "$DEPART#r=$rt" else DEPART)
        }
        // Mise à jour de l'interface sans réinstaller : la page est prévenue quand elle est prête
        MajWeb.verifier(applicationContext) { v ->
            runOnUiThread { try { webView.evaluateJavascript("window.__lumuMajWeb&&window.__lumuMajWeb($v)", null) } catch (e: Exception) {} }
        }
        recevoirPartage(intent)
    }

    override fun onSaveInstanceState(out: Bundle) { super.onSaveInstanceState(out); webView.saveState(out) }
    override fun onPause() {
        super.onPause()
        // Lecture ou envoi en cours : la page garde ses minuteries et ses transferts (écran éteint)
        if (lectureEnCours || envoiEnCours) webView.resumeTimers() else webView.onPause()
    }
    override fun onResume() {
        super.onResume(); webView.onResume()
        MajWeb.verifier(applicationContext) { v ->
            runOnUiThread { try { webView.evaluateJavascript("window.__lumuMajWeb&&window.__lumuMajWeb($v)", null) } catch (e: Exception) {} }
        }
    }
    override fun onDestroy() {
        fileCallback?.onReceiveValue(null)
        if (instance === this) instance = null
        radioWidget("com.lumu.radio.WIDGET_MAJ", null)
        stopService(Intent(this, LectureService::class.java))
        webView.destroy(); super.onDestroy()
    }

    companion object {
        @Volatile var instance: MainActivity? = null

        /** Renvoie à la page une action venue de la notification : pp, next, prev, stop. */
        fun action(a: String) {
            val m = instance ?: return
            m.runOnUiThread { m.webView.evaluateJavascript("window.__lumuMedia&&window.__lumuMedia('$a')", null) }
        }

        private const val DEPART = "https://appassets.androidplatform.net/index.html"
        private val AUDIO_EXT = setOf(".mp3", ".m4a", ".aac", ".ogg", ".oga", ".opus", ".wav", ".amr", ".wma", ".flac")
        private val VIDEO_EXT = setOf(".mp4", ".mov", ".mkv", ".webm", ".3gp")
    }
}
