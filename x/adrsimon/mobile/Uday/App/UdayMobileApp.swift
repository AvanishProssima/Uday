import SparkleTokens
import SwiftUI

@main
struct UdayMobileApp: App {
    @StateObject private var authViewModel = AuthViewModel()

    init() {
        SparkleFonts.registerFonts()
    }

    var body: some Scene {
        WindowGroup {
            ContentView()
                .background(Color.udayBackground.ignoresSafeArea())
                .environmentObject(authViewModel)
                .onOpenURL { url in
                    authViewModel.handleCallbackURL(url)
                }
        }
    }
}
