package io.github.spotlootwin.phone

import android.app.Application
import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.concurrent.TimeUnit

class SlwApp : Application() {
    override fun onCreate() {
        super.onCreate()
        Local(this)                                      // reads which language to speak
        Notify.channels(this)
        CheckWorker.schedule(this)
    }
}

/**
 * The phone's own schedule: Android runs this about every 30 minutes when there is a network, even with the app
 * closed and the PC off. It survives restarts (WorkManager keeps it).
 */
class CheckWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val problem = Radar.check(applicationContext)
        Autopilot.run(applicationContext)
        if (problem != null && runAttemptCount < 3) Result.retry() else Result.success()
    }

    companion object {
        private val online = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

        fun schedule(context: Context) {
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                "check", ExistingPeriodicWorkPolicy.KEEP,
                PeriodicWorkRequestBuilder<CheckWorker>(30, TimeUnit.MINUTES).setConstraints(online).build(),
            )
        }

        /** An autopilot run now. A run already going finishes first. */
        fun lootSoon(context: Context) {
            WorkManager.getInstance(context).enqueueUniqueWork("loot", ExistingWorkPolicy.APPEND_OR_REPLACE, OneTimeWorkRequestBuilder<LootWorker>().setConstraints(online).build())
        }

        /** A sync soon after a change (a game looted, a store switched), so the PC sees it without waiting. */
        fun syncSoon(context: Context) {
            WorkManager.getInstance(context).enqueueUniqueWork(
                "sync", ExistingWorkPolicy.REPLACE,
                OneTimeWorkRequestBuilder<SyncWorker>().setConstraints(online).setInitialDelay(5, TimeUnit.SECONDS).build(),
            )
        }
    }
}

class SyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        if (!Local(applicationContext).syncOn) return@withContext Result.success()
        if (GoogleSync.sync(applicationContext) != null && runAttemptCount < 3) Result.retry() else Result.success()
    }
}
