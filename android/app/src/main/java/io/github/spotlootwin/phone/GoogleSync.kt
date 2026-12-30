package io.github.spotlootwin.phone

import android.content.Context
import android.os.Build
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.Scope
import com.google.android.gms.tasks.Tasks
import io.github.spotlootwin.core.AuthExpired
import io.github.spotlootwin.core.Device
import io.github.spotlootwin.core.DriveAppFolder
import io.github.spotlootwin.core.merge
import io.github.spotlootwin.core.syncAccount
import java.util.concurrent.TimeUnit

/**
 * The shared account: the user's Google account, with the account file in Drive's hidden app folder. The phone asks
 * Google for the drive.appdata scope only, so it can see its own file and nothing else in the user's Drive.
 */
object GoogleSync {
    /** Google answers only once the project has its Google Cloud set-up (docs/PHONE-APP.md). Until then no button leads there. */
    const val READY = false
    private val SCOPE = Scope("https://www.googleapis.com/auth/drive.appdata")
    val request: AuthorizationRequest get() = AuthorizationRequest.builder().setRequestedScopes(listOf(SCOPE)).build()

    /** A token without asking the user, or null when Google needs the user (first sign-in, or access was removed). */
    private fun quietToken(context: Context): String? {
        val r: AuthorizationResult = Tasks.await(Identity.getAuthorizationClient(context).authorize(request), 30, TimeUnit.SECONDS)
        return if (r.hasResolution()) null else r.accessToken
    }

    /** Pull, merge, push. Never on the main thread. Returns a problem to show, or null. */
    fun sync(context: Context, token: String? = null): String? {
        val local = Local(context)
        val problem = runCatching {
            val t = token ?: quietToken(context) ?: throw AuthExpired()
            val now = System.currentTimeMillis()
            val mine = local.update { it.seenBy(local.deviceId, Device(Build.MODEL ?: "Phone", "phone", now)) }
            val merged = syncAccount(mine, DriveAppFolder({ t }))
            local.update { merge(it, merged) }     // keeps anything tapped while the sync ran
            local.syncedAt = now
            null
        }.getOrElse { e -> if (e is AuthExpired) "Sign in to Google again to keep the PC and phone in step" else "Could not reach Google Drive; will try again" }
        local.syncProblem = problem
        return problem
    }
}
