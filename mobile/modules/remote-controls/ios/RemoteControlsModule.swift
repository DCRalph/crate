import ExpoModulesCore
import MediaPlayer

/**
 Next and Previous, wherever the system offers them: the lock screen, Control
 Centre, headphones, and a car's Now Playing screen. The audio library handles
 play, pause and seeking and leaves these two alone, so the queue (which lives
 in JavaScript, `src/lib/player.ts`) is told about them here.

 While the phone is linked to another device the audio library has nothing on,
 and all of the lock screen is done here (`LinkedScreen`).
 */
public class RemoteControlsModule: Module {
  private var targets: [(MPRemoteCommand, Any)] = []
  private let linked = LinkedScreen()
  /// What iOS knows the app to be busy with, while it is. Touched on the main thread only.
  private var task = UIBackgroundTaskIdentifier.invalid

  public func definition() -> ModuleDefinition {
    Name("RemoteControls")

    Events("onNext", "onPrevious", "onPlay", "onPause", "onToggle", "onSeek")

    OnCreate {
      self.linked.pressed = { [weak self] event, body in self?.sendEvent(event, body) }
    }

    OnDestroy {
      DispatchQueue.main.async { [linked = self.linked] in linked.hide() }
    }

    // Puts what the linked device has on on the lock screen, or takes it off again.
    Function("showLinked") { (track: LinkedTrack) in
      DispatchQueue.main.async { self.linked.show(track) }
    }

    Function("hideLinked") {
      DispatchQueue.main.async { self.linked.hide() }
    }

    // Asks iOS to let the app run on with nothing sounding: a track asked for from the lock screen is on its way.
    Function("keepAwake") { (on: Bool) in
      DispatchQueue.main.async { self.keepAwake(on) }
    }

    // Greys out a button that would do nothing: Next on the last track.
    Function("setEnabled") { (next: Bool, previous: Bool) in
      DispatchQueue.main.async {
        let center = MPRemoteCommandCenter.shared()
        center.nextTrackCommand.isEnabled = next
        center.previousTrackCommand.isEnabled = previous
      }
    }

    OnStartObserving {
      let center = MPRemoteCommandCenter.shared()
      self.targets = [
        (center.nextTrackCommand, center.nextTrackCommand.addTarget { [weak self] _ in
          self?.sendEvent("onNext", [:])
          return .success
        }),
        (center.previousTrackCommand, center.previousTrackCommand.addTarget { [weak self] _ in
          self?.sendEvent("onPrevious", [:])
          return .success
        }),
      ]
    }

    OnStopObserving {
      for (command, target) in self.targets { command.removeTarget(target) }
      self.targets = []
    }
  }

  private func keepAwake(_ on: Bool) {
    let last = task
    task = on ? UIApplication.shared.beginBackgroundTask { [weak self] in self?.keepAwake(false) } : .invalid
    if last != .invalid { UIApplication.shared.endBackgroundTask(last) }
  }
}
