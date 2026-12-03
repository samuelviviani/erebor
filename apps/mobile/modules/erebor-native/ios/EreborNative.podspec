Pod::Spec.new do |s|
  s.name           = 'EreborNative'
  s.version        = '0.1.0'
  s.summary        = 'Erebor device controller (crates/erebor-mobile) for the phone app'
  s.homepage       = 'https://github.com/'
  s.license        = 'LicenseRef-ESAL-1.0'
  s.author         = 'Erebor'
  s.platforms      = { :ios => '15.1' }
  s.source         = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files   = '*.swift'
  # Built by ../build-ios.sh; not in git.
  s.vendored_frameworks = 'EreborCore.xcframework'
  # iroh (network watching, DNS) needs these from the system.
  s.frameworks = 'SystemConfiguration'
  s.libraries = 'resolv'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
