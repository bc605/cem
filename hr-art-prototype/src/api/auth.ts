import request from '@/utils/http'

/**
 * 登录
 * @param params 登录参数
 * @returns 登录响应
 */
export function fetchLogin(params: Api.Auth.LoginParams) {
  if (import.meta.env.MODE === 'prototype' && import.meta.env.VITE_HR_MOCK === 'true') {
    if (params.userName !== 'Super' || params.password !== '123456') {
      return Promise.reject(new Error('原型帳號為 Super / 123456'))
    }
    return Promise.resolve<Api.Auth.LoginResponse>({
      token: 'local-prototype',
      refreshToken: 'local-prototype'
    })
  }
  return request.post<Api.Auth.LoginResponse>({
    url: '/api/auth/login',
    params
    // showSuccessMessage: true // 显示成功消息
    // showErrorMessage: false // 不显示错误消息
  })
}

/**
 * 获取用户信息
 * @returns 用户信息
 */
export function fetchGetUserInfo() {
  if (import.meta.env.MODE === 'prototype' && import.meta.env.VITE_HR_MOCK === 'true') {
    return Promise.resolve<Api.Auth.UserInfo>({
      userId: 9001,
      userName: '林怡君（原型）',
      email: 'hr@example.invalid',
      roles: ['R_SUPER'],
      buttons: []
    })
  }
  return request.get<Api.Auth.UserInfo>({
    url: '/api/user/info'
    // 自定义请求头
    // headers: {
    //   'X-Custom-Header': 'your-custom-value'
    // }
  })
}
