Pod::Spec.new do |s|
  s.name           = 'Sharpness'
  s.version        = '1.0.0'
  s.summary        = 'Draws a scaled up window at the size it is seen at, on Apple TV.'
  s.author         = 'Crate'
  s.homepage       = 'https://github.com/DCRalph/crate'
  s.license        = { :type => 'Proprietary' }
  s.platforms      = { :tvos => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = '**/*.{h,m,mm,swift,hpp,cpp}'
end
