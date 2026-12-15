package cn.studev.device

import android.content.Context
import androidx.work.*
import kotlinx.coroutines.CancellationException
import cn.studev.data.AcademicRepository
import cn.studev.data.timetable
import java.io.IOException
import cn.studev.me.CampusSettings
import cn.studev.widget.CampusWidget
import java.util.concurrent.TimeUnit

/** Looks for new campus data, then rebuilds what lives outside the app from the person's line. */
class DeviceRefreshWorker(context: Context, parameters: WorkerParameters) : CoroutineWorker(context, parameters) {
    override suspend fun doWork(): Result = try {
        cn.studev.account.Accounts.get(applicationContext).current()
        val settings = CampusSettings(applicationContext).state.value
        // Keep the saved semester when the latest release cannot be reached or verified.
        try { AcademicRepository.discover(applicationContext, settings.klass) }
        catch (_: IOException) { }
        catch (_: IllegalArgumentException) { }
        val repo = AcademicRepository.open(applicationContext)
        val snapshot = repo.timetable(settings)
        val facts = PhoneFacts(snapshot.calendar, snapshot.rule, snapshot.line.term.term, snapshot.plan, snapshot.missing)
        DeviceSchedule.update(applicationContext, snapshot.line.lessonsAndExams(), settings.klass, settings, facts)
        CampusWidget.refreshAll(applicationContext)
        Result.success()
    } catch (e: CancellationException) { throw e } catch (_: Exception) {
        DeviceSchedule.tasksOnly(applicationContext)
        Result.retry()
    }
    companion object {
        fun enqueue(context: Context) {
            WorkManager.getInstance(context).enqueueUniqueWork("device-refresh", ExistingWorkPolicy.REPLACE, OneTimeWorkRequestBuilder<DeviceRefreshWorker>().build())
            schedule(context)
        }
        fun schedule(context: Context) {
            WorkManager.getInstance(context).enqueueUniquePeriodicWork("device-maintenance", ExistingPeriodicWorkPolicy.KEEP,
                PeriodicWorkRequestBuilder<DeviceRefreshWorker>(12, TimeUnit.HOURS).build())
        }
    }
}
