// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import AppKit
import SwiftUI

/// The menu bar menu: each copy with its status, and its quick actions.
struct MenuContent: View {
  @EnvironmentObject private var store: Store
  @Environment(\.openWindow) private var openWindow

  var body: some View {
    if store.checkouts.isEmpty {
      Text("No copy of MixOS on this Mac yet")
    }
    ForEach(store.checkouts) { checkout in
      let summary = store.summary(of: checkout)
      let busy = store.jobs[checkout.id]?.running == true
      Menu("\(summary.symbol)  \(store.title(of: checkout))  (\(checkout.shortPath)) — \(summary.text)") {
        if store.appURL(of: checkout) != nil {
          Button("Open in Browser") { store.open(checkout) }
        }
        Button(store.isRunning(checkout) ? "Restart" : "Start") {
          if store.isRunning(checkout) { store.restart(checkout) } else { store.start(checkout) }
        }
          .disabled(busy)
        Button("Stop") { store.stop(checkout) }
          .disabled(busy || !store.hasAnythingRunning(checkout))
        Divider()
        Button("Show Details…") { show(checkout.id) }
        Button("Show in Finder") { store.reveal(checkout) }
      }
    }
    Divider()
    Button("Open MixOS Launcher") { show(nil) }
    Button("Set Up a New Copy…") {
      show(nil)
      store.showingSetup = true
    }
    Button("Refresh") { store.refreshAll() }
    Divider()
    Button("Quit MixOS Launcher") { NSApp.terminate(nil) }
      .keyboardShortcut("q")
  }

  private func show(_ id: String?) {
    if let id { store.selection = id }
    openWindow(id: "main")
    NSApp.activate(ignoringOtherApps: true)
  }
}
